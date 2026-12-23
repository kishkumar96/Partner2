#!/usr/bin/env python3
"""Uploads a flood-depth store made by build_flood_zarr.py to S3-compatible storage (Wasabi), and checks it.

    python publish_flood_zarr.py /data/flood_to.zarr s3://spc-zarr-file/flood_depth/flood_to.zarr --dry-run
    python publish_flood_zarr.py /data/flood_to.zarr s3://spc-zarr-file/flood_depth/flood_to.zarr
    python publish_flood_zarr.py ... --prune          # also delete objects the local store no longer has

Needs fsspec and s3fs, and the Wasabi keys in the environment (the names wasabi.env uses):
WASABI_ENDPOINT_URL, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_DEFAULT_REGION.

The store is already Zarr v2, so nothing is converted. In order:
  1. the local store is checked: schema, every scenario complete (unless --allow-incomplete), consolidated
     metadata listing every array;
  2. objects already in the bucket with the same size and MD5 are left alone, so a dropped run can simply be
     started again; chunks go up before metadata, and the root .zmetadata last, so a reader never finds
     metadata that points at chunks not there yet;
  3. the bucket is listed and every object's size and MD5 (its ETag, for single-part uploads) compared with
     the local file. Anything missing, different or (with --prune) left over is an error.
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import sys
import time

import fsspec

METADATA = (".zarray", ".zgroup", ".zattrs", ".zmetadata")
SCHEMA = "partner2-flood-depth/1"


def s3_options() -> dict:
    options: dict = {}
    key, secret = os.environ.get("AWS_ACCESS_KEY_ID"), os.environ.get("AWS_SECRET_ACCESS_KEY")
    if key and secret:
        options["key"], options["secret"] = key, secret
    client = {}
    if os.environ.get("WASABI_ENDPOINT_URL"):
        client["endpoint_url"] = os.environ["WASABI_ENDPOINT_URL"]
    if os.environ.get("AWS_DEFAULT_REGION"):
        client["region_name"] = os.environ["AWS_DEFAULT_REGION"]
    if client:
        options["client_kwargs"] = client
    return options


def md5_of(path: str) -> str:
    digest = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def local_files(folder: str) -> dict[str, int]:
    found = {}
    for root, _, names in os.walk(folder):
        for name in names:
            full = os.path.join(root, name)
            found[os.path.relpath(full, folder).replace(os.sep, "/")] = os.path.getsize(full)
    return found


def remote_files(fs, root: str) -> dict[str, dict]:
    if not fs.exists(root):
        return {}
    prefix = root.rstrip("/") + "/"
    return {
        path[len(prefix):]: info
        for path, info in fs.find(root, detail=True).items()
        if info.get("type", "file") == "file"
    }


def etag_md5(info: dict) -> str | None:
    """The MD5 an S3 listing reports, when the object was a single-part upload; None otherwise."""
    tag = str(info.get("ETag") or info.get("etag") or "").strip('"')
    return tag if len(tag) == 32 and "-" not in tag else None


def check_local(store: str, allow_incomplete: bool) -> dict:
    with open(os.path.join(store, ".zmetadata")) as f:
        meta = json.load(f)["metadata"]
    root = meta.get(".zattrs", {})
    if root.get("schema") != SCHEMA:
        raise SystemExit(f"{store} is not a flood-depth store (schema {root.get('schema')!r})")
    import zarr

    group = zarr.open_group(store, mode="r", zarr_format=2)
    incomplete = []
    for product, areas in root.get("products", {}).items():
        for area in areas:
            complete = group[f"{product}/{area}/complete"][:]
            if group[f"{product}/{area}"].attrs.get("complete") != complete.astype(int).tolist():
                raise SystemExit(f"{product}/{area}: the 'complete' attribute does not match the array; "
                                 "run the build again to refresh it")
            if not complete.all():
                incomplete.append(f"{product}/{area} ({int(complete.sum())}/{complete.size})")
            levels = group[f"{product}/{area}"].attrs["levels"]
            for level in levels:
                for name in (level["array"], level["presence"]):
                    if f"{product}/{area}/{name}/.zarray" not in meta:
                        raise SystemExit(f"{product}/{area}/{name} is not in the consolidated metadata")
    if incomplete and not allow_incomplete:
        raise SystemExit("Not every scenario is complete; finish the build or pass --allow-incomplete: "
                         + ", ".join(incomplete))
    return root


def upload_order(files: list[str]) -> list[str]:
    chunks = sorted(f for f in files if f.rsplit("/", 1)[-1] not in METADATA)
    metadata = sorted((f for f in files if f.rsplit("/", 1)[-1] in METADATA),
                      key=lambda f: (f == ".zmetadata", f.count("/") == 0, f))
    return chunks + metadata


def put_with_retries(fs, local: str, target: str, attempts: int = 5) -> None:
    for attempt in range(1, attempts + 1):
        try:
            fs.put_file(local, target)
            return
        except Exception:
            if attempt == attempts:
                raise
            time.sleep(2 * attempt)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("store", help="the local store folder")
    ap.add_argument("destination", help="e.g. s3://spc-zarr-file/flood_depth/flood_to.zarr")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--prune", action="store_true", help="delete objects at the destination the store does not have")
    ap.add_argument("--allow-incomplete", action="store_true")
    ap.add_argument("--workers", type=int, default=16, help="chunk uploads at a time")
    args = ap.parse_args(argv)

    root_attrs = check_local(args.store, args.allow_incomplete)
    files = local_files(args.store)
    hashes = {name: md5_of(os.path.join(args.store, name)) for name in files}
    print(f"{args.store}: {root_attrs.get('country')} store, {len(files)} files, "
          f"{sum(files.values()) / 1e6:.1f} MB", flush=True)

    options = s3_options() if args.destination.startswith("s3://") else {}
    fs, root = fsspec.core.url_to_fs(args.destination.rstrip("/"), **options)
    existing = remote_files(fs, root)
    same = {name for name, info in existing.items()
            if name in files and info.get("size") == files[name] and etag_md5(info) in (None, hashes[name])}
    # metadata is always sent again: it is small, and a stale .zmetadata would hide new arrays
    to_send = [f for f in upload_order(list(files))
               if f not in same or f.rsplit("/", 1)[-1] in METADATA]
    stale = sorted(set(existing) - set(files))
    print(f"{len(files) - len(to_send)} objects already in place; {len(to_send)} to upload "
          f"({sum(files[f] for f in to_send) / 1e6:.1f} MB); {len(stale)} at the destination the store lacks"
          + ("" if args.prune else " (kept; --prune deletes them)"), flush=True)
    if args.dry_run:
        print("Dry run: nothing uploaded.")
        return 0

    # chunks in parallel (a store has tens of thousands of small objects), then the metadata in order,
    # only once every chunk is up
    chunks = [f for f in to_send if f.rsplit("/", 1)[-1] not in METADATA]
    metadata = [f for f in to_send if f.rsplit("/", 1)[-1] in METADATA]
    done = 0

    def put(name):
        put_with_retries(fs, os.path.join(args.store, name), f"{root.rstrip('/')}/{name}")

    with cf.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        for _ in pool.map(put, chunks):
            done += 1
            if done % 500 == 0:
                print(f"  uploaded {done} of {len(to_send)}", flush=True)
    for name in metadata:
        put(name)
        done += 1
    print(f"  uploaded {done} of {len(to_send)}", flush=True)
    if args.prune and stale:
        for name in stale:
            fs.rm_file(f"{root.rstrip('/')}/{name}")
        print(f"Deleted {len(stale)} objects the store no longer has.")

    fs.invalidate_cache()
    uploaded = remote_files(fs, root)
    missing = sorted(set(files) - set(uploaded))
    sizes = sorted(f for f in files if f in uploaded and uploaded[f].get("size") != files[f])
    hashes_off = sorted(f for f in files if f in uploaded and etag_md5(uploaded[f]) not in (None, hashes[f]))
    unhashed = sum(1 for f in files if f in uploaded and etag_md5(uploaded[f]) is None)
    leftover = sorted(set(uploaded) - set(files)) if args.prune else []
    if missing or sizes or hashes_off or leftover:
        print(f"Upload check FAILED: missing {missing[:5]}, sizes {sizes[:5]}, MD5 {hashes_off[:5]}, "
              f"left over {leftover[:5]}", file=sys.stderr)
        return 1
    print(f"Published {len(files)} objects to {args.destination}: names and sizes match"
          + (f", MD5 matches for {len(files) - unhashed}" if len(files) - unhashed else "")
          + (f" ({unhashed} objects report no MD5)" if unhashed else "") + ".")
    return 0


if __name__ == "__main__":
    sys.exit(main())
