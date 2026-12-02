#!/usr/bin/env python3
"""Integrity check of hazard Zarr groups published to Wasabi, against the v3 source store they came from.

    python verify_hazard_zarr.py --source /path/to/hazard_catalog.zarr --group synthetic_tcs --group swell_driven

Read-only and needs no credentials: the bucket listing and objects are public. It needs numpy, zarr and numcodecs
(`pip install "zarr==3.1.6" numcodecs numpy`), not Django.

"Every object uploaded" is not "the data is right", so this goes past HTTP status:

  1. inventory: every expected chunk is present, nothing unexpected is, each chunk has the source's size, and its
     content hash (the object's ETag) equals the MD5 of the source file (single-part uploads only);
  2. metadata: .zarray / .zattrs are readable and match the source (shape, chunks, dtype, dimension order);
  3. coordinates: the slr and event arrays, decoded from the bucket, equal the source's values;
  4. raster values: sampled depth chunks are decoded from the bucket's bytes and compared, value for value, with
     what the source store returns at the same [event, slr] index (which also proves the indexing), checked for
     physical plausibility, and flooded area is checked not to shrink as sea level rises;
  5. every expected object answers HEAD 200 (no 404);
  6. other groups are still there.

Exit status 0 when every check passes. Transient network errors are retried; an HTTP status is never retried away.
"""
import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import random
import re
import sys
import time
import urllib.error
import urllib.request

import numcodecs
import numpy as np
import zarr

results = []


def record(ok, name, detail=""):
    results.append(bool(ok))
    print(f"{'PASS' if ok else 'FAIL'}  {name}{(' - ' + detail) if detail else ''}", flush=True)


def retrying(fn, attempts=6):
    for n in range(1, attempts + 1):
        try:
            return fn()
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, OSError, TimeoutError):
            if n == attempts:
                raise
            time.sleep(1.5 * n)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", required=True, help="the v3 hazard_catalog.zarr folder the groups were published from")
    ap.add_argument("--group", action="append", required=True, help="top-level group to check (repeatable)")
    ap.add_argument("--bucket-url", default="https://s3.ap-southeast-2.wasabisys.com/spc-zarr-file")
    ap.add_argument("--prefix", default="hazard_catalog.zarr")
    ap.add_argument("--other-group", action="append", default=[], metavar="NAME=COUNT",
                    help="a group that must be untouched, with its expected object count (COUNT may be '>0')")
    ap.add_argument("--samples", type=int, default=24, help="random chunks to decode, besides the fixed ones")
    ap.add_argument("--seed", type=int, default=20261202)
    args = ap.parse_args()
    bucket, prefix, source = args.bucket_url.rstrip("/"), args.prefix, args.source
    src = zarr.open_group(source, mode="r")
    rng = random.Random(args.seed)

    def get(url, timeout=60):
        def once():
            with urllib.request.urlopen(url, timeout=timeout) as r:
                return r.status, r.read()
        return retrying(once)

    def listing(sub):
        out, token = {}, None
        while True:
            url = f"{bucket}/?list-type=2&prefix={prefix}/{sub}&max-keys=1000" + (f"&continuation-token={token}" if token else "")
            body = get(url)[1].decode()
            for key, etag, size in re.findall(r"<Key>([^<]+)</Key>.*?<ETag>([^<]*)</ETag>.*?<Size>(\d+)</Size>", body, re.S):
                out[key[len(prefix) + 1:]] = (etag.replace("&quot;", "").replace('"', "").lower(), int(size))
            nxt = re.search(r"<NextContinuationToken>([^<]+)</NextContinuationToken>", body)
            if not nxt:
                return out
            token = nxt.group(1)

    def md5_file(path):
        h = hashlib.md5()
        with open(path, "rb") as f:
            for block in iter(lambda: f.read(1 << 20), b""):
                h.update(block)
        return h.hexdigest()

    def v3_chunks(group, array):
        root = os.path.join(source, group, array, "c")
        for folder, _, names in os.walk(root):
            for name in names:
                path = os.path.join(folder, name)
                yield ".".join(os.path.relpath(path, root).split(os.sep)), path

    def head(key):
        req = urllib.request.Request(f"{bucket}/{prefix}/{key}", method="HEAD")

        def once():
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status
        try:
            return retrying(once)
        except urllib.error.HTTPError as error:
            return error.code

    for g in args.group:
        print(f"\n=== {g}", flush=True)
        remote = listing(f"{g}/")
        arrays = {a: src[g][a] for a in ("depth", "slr", "event")}

        expected = {f"{g}/{a}/{name}": path for a in arrays for name, path in v3_chunks(g, a)}
        meta = {f"{g}/.zgroup", f"{g}/.zattrs"} | {f"{g}/{a}/{f}" for a in arrays for f in (".zarray", ".zattrs")}
        missing = sorted(set(expected) - set(remote))
        extra = sorted(set(remote) - set(expected) - meta)
        record(not missing, f"{g}: every expected chunk object is present", f"{len(expected)} expected, {len(missing)} missing {missing[:3]}")
        record(not extra, f"{g}: nothing unexpected in the bucket", f"{len(extra)} extra {extra[:3]}")
        record(meta <= set(remote), f"{g}: all {len(meta)} metadata objects present", f"missing {sorted(meta - set(remote))}")
        wrong_size = [k for k, p in expected.items() if k in remote and remote[k][1] != os.path.getsize(p)]
        record(not wrong_size, f"{g}: every chunk has the source's exact size", f"{len(wrong_size)} differ {wrong_size[:3]}")
        with cf.ThreadPoolExecutor(8) as pool:
            local_md5 = dict(zip(expected, pool.map(md5_file, expected.values())))
        bad_hash = [k for k in expected if k in remote and remote[k][0] != local_md5[k]]
        multipart = [k for k in expected if k in remote and "-" in remote[k][0]]
        record(not bad_hash and not multipart, f"{g}: every chunk's content hash (ETag) equals the MD5 of the source file",
               f"{len(bad_hash)} differ, {len(multipart)} multipart (cannot compare)")

        for a, arr in arrays.items():
            z = json.loads(get(f"{bucket}/{prefix}/{g}/{a}/.zarray")[1])
            ok = z["shape"] == list(arr.shape) and z["chunks"] == list(arr.chunks) and np.dtype(z["dtype"]) == arr.dtype and z["zarr_format"] == 2
            record(ok, f"{g}/{a}: .zarray readable and matches the source (shape, chunks, dtype)", f"{z['shape']} {z['chunks']} {z['dtype']}")
            dims = json.loads(get(f"{bucket}/{prefix}/{g}/{a}/.zattrs")[1]).get("_ARRAY_DIMENSIONS")
            want = list(getattr(arr.metadata, "dimension_names", None) or [])
            record(dims == want, f"{g}/{a}: dimension order matches the source", f"{dims}")
        listed = json.loads(get(f"{bucket}/{prefix}/.zmetadata")[1])["metadata"]
        record(all(f"{g}/{a}/.zarray" in listed for a in arrays), f"{g}: the root .zmetadata lists its arrays")

        for key in (f"{g}/slr/0", f"{g}/event/0"):
            try:
                status = get(f"{bucket}/{prefix}/{key}")[0]
            except urllib.error.HTTPError as error:
                status = error.code
            record(status == 200, f"{key} answers 200", f"HTTP {status}")
        for a in ("slr", "event"):
            z = json.loads(get(f"{bucket}/{prefix}/{g}/{a}/.zarray")[1])
            raw = get(f"{bucket}/{prefix}/{g}/{a}/0")[1]
            values = np.frombuffer(numcodecs.Zstd().decode(raw), dtype=np.dtype(z["dtype"])).reshape(z["shape"])
            record(np.array_equal(values, arrays[a][:]), f"{g}/{a}: coordinate values decoded from the bucket equal the source",
                   f"{len(values)} values, first {[str(v) for v in values[:3]]}")
        slr = np.frombuffer(numcodecs.Zstd().decode(get(f"{bucket}/{prefix}/{g}/slr/0")[1]), dtype="<f8")
        record(bool(np.all(np.diff(slr) > 0)) and slr[0] == 0, f"{g}/slr: strictly increasing from 0", f"{[float(v) for v in slr]}")

        n_event, n_slr = arrays["depth"].shape[:2]
        ny, nx = arrays["depth"].shape[2:]
        dt = arrays["depth"].dtype
        picks = {(0, 0), (n_event - 1, n_slr - 1), (0, n_slr - 1), (n_event - 1, 0)} | {(0, j) for j in range(n_slr)}
        picks |= {(rng.randrange(n_event), rng.randrange(n_slr)) for _ in range(args.samples)}
        unequal, implausible, with_data, deepest = [], [], 0, 0.0
        for (i, j) in sorted(picks):
            raw = get(f"{bucket}/{prefix}/{g}/depth/{i}.{j}.0.0", timeout=120)[1]
            remote_vals = np.frombuffer(numcodecs.Zstd().decode(raw), dtype=dt).reshape(ny, nx)
            if not np.array_equal(remote_vals, np.asarray(arrays["depth"][i, j, :, :]), equal_nan=True):
                unequal.append((i, j))
            fin = np.isfinite(remote_vals)
            if fin.any():
                lo, hi = float(remote_vals[fin].min()), float(remote_vals[fin].max())
                if lo < 0 or hi > 60:
                    implausible.append((i, j, lo, hi))
                if hi > 0:
                    with_data += 1
                deepest = max(deepest, hi)
        record(not unequal, f"{g}/depth: {len(picks)} sampled chunks decoded from the bucket equal the source at the same [event, slr] index",
               f"{len(unequal)} differ {unequal[:3]}")
        record(not implausible, f"{g}/depth: sampled depths are physically plausible (0 to 60 m)", f"{implausible[:3]}")
        record(with_data > 0, f"{g}/depth: sampled chunks contain real (non-empty) values", f"{with_data} of {len(picks)} have wet cells; deepest {deepest:.2f} m")
        for ev in sorted({i for i, _ in picks})[:3]:
            areas = []
            for j in range(n_slr):
                raw = get(f"{bucket}/{prefix}/{g}/depth/{ev}.{j}.0.0", timeout=120)[1]
                areas.append(int(np.count_nonzero(np.nan_to_num(np.frombuffer(numcodecs.Zstd().decode(raw), dtype=dt)) > 0)))
            record(all(b >= a * 0.98 for a, b in zip(areas, areas[1:])), f"{g}: event {ev}: flooded cells do not shrink as sea level rises", f"{areas}")

        keys = sorted(set(expected) | meta)
        with cf.ThreadPoolExecutor(6) as pool:
            codes = list(pool.map(head, keys))
        bad = [(k, c) for k, c in zip(keys, codes) if c != 200]
        record(not bad, f"{g}: HEAD on all {len(keys)} objects returns 200", f"{len(bad)} not 200 {bad[:3]}")

    if args.other_group:
        print("\n=== other groups", flush=True)
    for spec in args.other_group:
        name, _, count = spec.partition("=")
        found = len(listing(f"{name}/"))
        record((found > 0) if count in ("", ">0") else (found == int(count)), f"{name} is still there", f"{found} objects (expected {count or '>0'})")

    print(f"\n{sum(results)} passed, {len(results) - sum(results)} failed", flush=True)
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
