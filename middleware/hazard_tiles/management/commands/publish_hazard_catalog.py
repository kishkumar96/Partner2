"""Publishes the hazard catalogue Zarr store to S3-compatible storage (Wasabi) as Zarr v2.

    manage.py publish_hazard_catalog s3://spc-zarr-file/hazard_catalog.zarr
    manage.py publish_hazard_catalog s3://spc-zarr-file/hazard_catalog.zarr --dry-run
    manage.py publish_hazard_catalog s3://... --source /path/to/hazard_catalog.zarr --replace
    manage.py publish_hazard_catalog s3://... --group synthetic_tcs --group swell_driven

``--group`` completes named top-level groups in a store that is already published (for example the two
large groups that were left for a second upload). It never deletes anything, leaves every other group
alone, uploads only the objects that are missing or different (so it can be run again after a dropped
connection), and still sends chunks before metadata.


The store on disk is Zarr v3 made of ``bytes`` + ``zstd`` arrays. A v3 chunk is the same compressed
bytes as a v2 chunk under a different name, so the chunks are copied unchanged and only the metadata
is rewritten (dimension names become ``_ARRAY_DIMENSIONS``, which xarray reads). Nothing is
re-encoded. Before anything is uploaded every block of the result is compared with the original;
after it, the names and sizes in the bucket are compared with what was sent.

Chunk files go up first and the metadata last, so a reader never finds metadata that points at
chunks which are not there yet. The destination is the same ``s3://`` address
``HAZARD_CATALOG_STORE`` takes; the endpoint and keys come from the environment (hazard_tiles/store.py).
"""

import filecmp
import itertools
import json
import math
import os
import shutil
import tempfile
import time

import fsspec
import numcodecs
import numpy as np
import zarr
from django.core.management.base import BaseCommand, CommandError
from zarr.codecs import BytesCodec, ZstdCodec

from hazard_tiles import store

METADATA_FILES = (".zarray", ".zgroup", ".zattrs", ".zmetadata")


def is_metadata(relative_path: str) -> bool:
    return relative_path.rsplit("/", 1)[-1] in METADATA_FILES


def convert_to_v2(source: str, target: str, only: "set[str] | None" = None) -> int:
    """Write a Zarr v2 copy of the v3 store at ``source`` into ``target``; returns the chunk count.

    With ``only``, just those top-level groups are copied (the root metadata is still written).
    """
    src = zarr.open_group(source, mode="r")
    if src.metadata.zarr_format != 3:
        raise CommandError(f"{source} is Zarr v{src.metadata.zarr_format}; this converts v3 stores.")
    dst = zarr.open_group(target, mode="w", zarr_format=2)
    dst.attrs.update(dict(src.attrs))
    copied = 0

    def walk(sgroup, dgroup, relative):
        nonlocal copied
        for name, node in sgroup.members():
            if only is not None and not relative and name not in only:
                continue
            path = f"{relative}/{name}" if relative else name
            if isinstance(node, zarr.Group):
                walk(node, dgroup.create_group(name, attributes=dict(node.attrs)), path)
                continue
            codecs = node.metadata.codecs
            if [type(c) for c in codecs] != [BytesCodec, ZstdCodec]:
                raise CommandError(
                    f"{path}: codecs {[type(c).__name__ for c in codecs]} cannot be copied unchanged "
                    "(expected bytes + zstd)."
                )
            if codecs[0].endian is not None and codecs[0].endian.value != "little":
                raise CommandError(f"{path}: not little-endian.")
            fill = node.fill_value
            if isinstance(fill, (float, np.floating)) and np.isnan(fill):
                v2_fill = fill  # NaN means "no data" either way
            elif not fill:
                # v3 uses 0 / 0.0 / "" only for chunks never written. In v2, xarray reads the same
                # field as a missing-data marker and would turn every real 0 (a 0 m sea-level rise,
                # pixel index 0) into NaN, so it is left unset: never-written chunks still read as 0.
                v2_fill = None
            else:
                raise CommandError(
                    f"{path}: fill value {fill!r} would be read as missing data by xarray in Zarr v2."
                )
            attrs = dict(node.attrs)
            dims = getattr(node.metadata, "dimension_names", None)
            if dims:
                attrs["_ARRAY_DIMENSIONS"] = list(dims)
            dgroup.create_array(
                name, shape=node.shape, chunks=node.chunks, dtype=node.dtype,
                fill_value=v2_fill, filters=None,
                compressors=numcodecs.Zstd(level=codecs[1].level), attributes=attrs,
            )
            chunk_root = os.path.join(source, path, "c")
            for folder, _, files in os.walk(chunk_root):
                for filename in files:
                    index = os.path.relpath(os.path.join(folder, filename), chunk_root).split(os.sep)
                    shutil.copyfile(os.path.join(folder, filename), os.path.join(target, path, ".".join(index)))
                    copied += 1

    walk(src, dst, "")
    zarr.consolidate_metadata(target, zarr_format=2)
    return copied


def arrays_of(group, prefix="", only: "set[str] | None" = None):
    for name, node in group.members():
        if only is not None and not prefix and name not in only:
            continue
        path = f"{prefix}/{name}" if prefix else name
        if isinstance(node, zarr.Group):
            yield from arrays_of(node, path)
        else:
            yield path, node


def compare_stores(
    source: str, converted: str, only: "set[str] | None" = None, blocks_too: bool = True
) -> tuple[int, int]:
    """Compare every block of every array. Returns (arrays, blocks); raises on the first difference.

    With ``blocks_too=False`` only shape, type and chunking are compared (use `compare_chunk_bytes` for the data).
    """
    a, b = zarr.open_group(source, mode="r"), zarr.open_group(converted, mode="r")
    arrays = blocks = 0
    for path, original in arrays_of(a, only=only):
        copy = b[path]
        if (original.shape, original.dtype, original.chunks) != (copy.shape, copy.dtype, copy.chunks):
            raise CommandError(f"{path}: shape, type or chunking differs after conversion")
        if not blocks_too:
            arrays += 1
            continue
        grid = [math.ceil(s / c) for s, c in zip(original.shape, original.chunks)]
        for index in itertools.product(*[range(n) for n in grid]):
            window = tuple(
                slice(i * c, min((i + 1) * c, s)) for i, c, s in zip(index, original.chunks, original.shape)
            )
            x, y = original[window], copy[window]
            same = np.array_equal(x, y, equal_nan=True) if x.dtype.kind == "f" else np.array_equal(x, y)
            if not same:
                raise CommandError(f"{path}: block {index} differs after conversion")
            blocks += 1
        arrays += 1
    return arrays, blocks


def compare_chunk_bytes(source: str, converted: str, only: "set[str] | None" = None) -> int:
    """Every chunk file of the copy is byte-for-byte the source's (a v3 chunk `c/0/1` is the v2 chunk `0.1`).

    Faster than decoding every block, and stronger: identical bytes decode identically. Returns the chunk count;
    raises on a missing, extra or different chunk.
    """
    checked = 0
    for path, _ in arrays_of(zarr.open_group(source, mode="r"), only=only):
        chunk_root = os.path.join(source, path, "c")
        expected = set()
        for folder, _, names in os.walk(chunk_root):
            for name in names:
                original = os.path.join(folder, name)
                index = os.path.relpath(original, chunk_root).split(os.sep)
                copy = os.path.join(converted, path, ".".join(index))
                expected.add(os.path.basename(copy))
                if not os.path.exists(copy) or not filecmp.cmp(original, copy, shallow=False):
                    raise CommandError(f"{path}: chunk {'.'.join(index)} differs after conversion")
                checked += 1
        present = {n for n in os.listdir(os.path.join(converted, path)) if n[0].isdigit()}
        if present != expected:
            raise CommandError(f"{path}: the copy has chunks the source does not: {sorted(present - expected)[:3]}")
    return checked


def compare_decoded(source: str, converted: str, only: "set[str] | None" = None) -> int:
    """Compare what xarray decodes from each group's coordinates and variables in the two stores.

    The raw arrays can match while xarray reads them differently (a fill value read as missing data
    turns a real 0 into NaN and an integer index into floats), so the check has to go through it.
    Returns the number of groups compared.
    """
    import xarray as xr

    groups = 0
    seen = set()
    for path, _ in arrays_of(zarr.open_group(source, mode="r"), only=only):
        group = path.rsplit("/", 1)[0] if "/" in path else ""
        if group in seen:
            continue
        seen.add(group)
        a, b = xr.open_zarr(source, group=group or None), xr.open_zarr(converted, group=group or None)
        for name in list(a.coords) + list(a.data_vars):
            if (a[name].dtype, a[name].dims) != (b[name].dtype, b[name].dims):
                raise CommandError(
                    f"{group}/{name}: xarray reads {a[name].dtype} {a[name].dims} from the original but "
                    f"{b[name].dtype} {b[name].dims} from the copy"
                )
        for name in a.coords:
            x, y = a[name].values, b[name].values
            if not np.array_equal(x, y, equal_nan=x.dtype.kind == "f"):
                raise CommandError(f"{group}/{name}: xarray reads different values from the copy: {x[:3]} vs {y[:3]}")
        if a.attrs != b.attrs:
            raise CommandError(f"{group}: attributes differ after conversion")
        groups += 1
    return groups


def local_files(folder: str) -> dict[str, int]:
    found = {}
    for root, _, names in os.walk(folder):
        for name in names:
            found[os.path.relpath(os.path.join(root, name), folder).replace(os.sep, "/")] = os.path.getsize(
                os.path.join(root, name)
            )
    return found


def remote_files(fs, root: str) -> dict[str, int]:
    """Every object under ``root`` and its size, from one listing."""
    if not fs.exists(root):
        return {}
    prefix = root.rstrip("/") + "/"
    return {
        path[len(prefix):]: info["size"]
        for path, info in fs.find(root, detail=True).items()
        if info.get("type", "file") == "file"
    }


def source_bytes(source: str, groups: "set[str]") -> int:
    """Disk the converted copy of these top-level groups will need (their files, unchanged)."""
    total = 0
    for group in groups:
        for folder, _, names in os.walk(os.path.join(source, group)):
            total += sum(os.path.getsize(os.path.join(folder, name)) for name in names)
    return total


def put_with_retries(fs, local: str, target: str, attempts: int = 4) -> None:
    """One object, retried with a growing pause: a long upload over a poor link will drop a few."""
    for attempt in range(1, attempts + 1):
        try:
            fs.put_file(local, target)
            return
        except Exception:
            if attempt == attempts:
                raise
            time.sleep(2 * attempt)


class Command(BaseCommand):
    help = "Convert the hazard catalogue Zarr store to v2, verify it, and upload it to S3-compatible storage."

    def add_arguments(self, parser):
        parser.add_argument("destination", help="where to publish it, e.g. s3://spc-zarr-file/hazard_catalog.zarr")
        parser.add_argument("--source", default=None, help="the v3 store to publish (default: the configured store)")
        parser.add_argument("--dry-run", action="store_true", help="convert and verify, upload nothing")
        parser.add_argument(
            "--replace", action="store_true",
            help="delete what is already at the destination first (by default an existing store is left alone)",
        )
        parser.add_argument(
            "--group", action="append", default=None, metavar="NAME",
            help="publish only this top-level group into a store that is already there (repeat for several). "
                 "Deletes nothing, leaves other groups alone, and uploads only what is missing or different, "
                 "so it is safe to run again.",
        )

    def handle(self, *args, **options):
        source = options["source"] or store.store_location()
        if store.is_remote(source):
            raise CommandError("--source must be a folder on disk")
        destination = options["destination"].rstrip("/")
        groups = set(options["group"] or [])
        if groups and options["replace"]:
            raise CommandError("--group never deletes anything, so it cannot be combined with --replace.")
        only = groups or None
        if only:
            available = {name for name, _ in zarr.open_group(source, mode="r").members()}
            unknown = sorted(only - available)
            if unknown:
                raise CommandError(f"{source} has no group {unknown}; it has {sorted(available)}.")

        fs, root = fsspec.core.url_to_fs(destination, **store.s3_options())
        existing = remote_files(fs, root)
        if only:
            if ".zgroup" not in existing:
                raise CommandError(
                    f"{destination} is not a published store yet, so there is nothing to add groups to; "
                    "publish the whole store first (without --group)."
                )
        elif existing and not options["replace"] and not options["dry_run"]:
            raise CommandError(f"{destination} already has {len(existing)} objects; pass --replace to publish over it.")

        with tempfile.TemporaryDirectory() as workdir:
            if only:
                needed, free = source_bytes(source, only), shutil.disk_usage(workdir).free
                if free < needed * 1.05:
                    raise CommandError(
                        f"The converted copy needs about {needed / 1e9:.1f} GB in {workdir}, which has "
                        f"{free / 1e9:.1f} GB free. Set TMPDIR to a bigger folder."
                    )
            converted = os.path.join(workdir, "hazard_catalog_v2.zarr")
            chunks = convert_to_v2(source, converted, only)
            self.stdout.write(f"Converted {source} to Zarr v2: {chunks} chunk files copied unchanged.")
            if only:
                arrays, _ = compare_stores(source, converted, only, blocks_too=False)
                chunk_count = compare_chunk_bytes(source, converted, only)
                self.stdout.write(
                    f"Verified: {arrays} arrays with the same shape, type and chunking; "
                    f"{chunk_count} chunk files byte-for-byte identical to the original."
                )
            else:
                arrays, blocks = compare_stores(source, converted)
                self.stdout.write(f"Verified: {arrays} arrays, {blocks} blocks, all identical to the original.")
            decoded = compare_decoded(source, converted, only)
            self.stdout.write(f"Verified: xarray reads the coordinates of all {decoded} groups exactly as before.")

            files = local_files(converted)
            if only:
                # The root files describe the whole store and are left exactly as published
                files = {name: size for name, size in files.items() if "/" in name}
                self.check_root_metadata(fs, root, files)
            ordered = sorted(f for f in files if not is_metadata(f)) + sorted(
                (f for f in files if is_metadata(f)), key=lambda f: (f.endswith(".zmetadata"), f == ".zgroup", f)
            )
            self.stdout.write(f"{len(files)} files, {sum(files.values()) / 1e6:.1f} MB.")

            if only:
                to_upload = [f for f in ordered if existing.get(f) != files[f]]
                conflicts = [f for f in to_upload if is_metadata(f) and f in existing]
                if conflicts:
                    raise CommandError(
                        f"These metadata files are already published and differ from the source, so nothing was "
                        f"uploaded: {conflicts[:5]}. Settle which is right before overwriting them."
                    )
                self.stdout.write(
                    f"{len(files) - len(to_upload)} files are already in place; "
                    f"{len(to_upload)} to upload ({sum(files[f] for f in to_upload) / 1e6:.1f} MB)."
                )
            else:
                to_upload = ordered
            if options["dry_run"]:
                self.stdout.write("Dry run: nothing uploaded.")
                return

            if existing and not only:
                fs.rm(root, recursive=True)
                self.stdout.write(f"Removed the {len(existing)} existing objects at {destination}.")
            for count, relative in enumerate(to_upload, start=1):
                target = f"{root.rstrip('/')}/{relative}"
                fs.makedirs(target.rsplit("/", 1)[0], exist_ok=True)
                put_with_retries(fs, os.path.join(converted, relative), target)
                if only and (count % 250 == 0 or count == len(to_upload)):
                    self.stdout.write(f"  uploaded {count} of {len(to_upload)}")

        uploaded = remote_files(fs, root)
        if only:
            uploaded = {k: v for k, v in uploaded.items() if k.split("/", 1)[0] in only}
        missing = sorted(set(files) - set(uploaded))
        unexpected = sorted(set(uploaded) - set(files))
        wrong = sorted(k for k in files if k in uploaded and files[k] != uploaded[k])
        if missing or unexpected or wrong:
            raise CommandError(f"Upload check failed: missing {missing[:5]}, unexpected {unexpected[:5]}, sizes {wrong[:5]}")
        scope = f" for {sorted(only)}" if only else ""
        self.stdout.write(
            self.style.SUCCESS(f"Published {len(uploaded)} objects to {destination}{scope}; names and sizes match.")
        )

    def check_root_metadata(self, fs, root: str, files: dict) -> None:
        """The published root `.zmetadata` must already list these groups' arrays: it is not rewritten here."""
        try:
            listed = json.loads(fs.cat(f"{root.rstrip('/')}/.zmetadata"))["metadata"]
        except Exception as error:
            raise CommandError(f"Could not read the published .zmetadata: {error}") from error
        absent = sorted(f for f in files if f.endswith("/.zarray") and f not in listed)
        if absent:
            raise CommandError(
                f"The published .zmetadata does not list {absent[:3]}, and --group leaves it alone. "
                "Publish the whole store instead."
            )
