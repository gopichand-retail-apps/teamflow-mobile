"""Check the embedded Hermes bundle and every 64-bit ELF load segment."""

import argparse
import hashlib
from pathlib import Path
import struct
import zipfile


def check_library(archive, name, machine):
    with archive.open(name) as library:
        header = library.read(64)
        if header[:6] != b"\x7fELF\x02\x01" or struct.unpack_from("<H", header, 18)[0] != machine:
            raise ValueError(f"Unexpected ELF class, endianness or architecture in {name}")
        offset = struct.unpack_from("<Q", header, 32)[0]
        size, count = struct.unpack_from("<HH", header, 54)
        if size != 56 or not count:
            raise ValueError(f"Invalid program headers in {name}")
        library.seek(offset)
        alignments = []
        for _ in range(count):
            kind, _, file_offset, virtual_address, _, _, _, alignment = struct.unpack("<IIQQQQQQ", library.read(size))
            if kind == 1:
                if alignment < 16384 or (virtual_address - file_offset) % 16384:
                    raise ValueError(f"Invalid 16 KB load segment in {name}")
                alignments.append(alignment)
        if not alignments:
            raise ValueError(f"No load segments in {name}")
        return min(alignments)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--allow-x86-rehearsal", action="store_true")
    args = parser.parse_args()
    with args.bundle.open("rb") as bundle:
        print(f"SHA-256 {hashlib.file_digest(bundle, 'sha256').hexdigest()}")
    with zipfile.ZipFile(args.bundle) as archive:
        abi_machines = {"arm64-v8a": 183}
        if args.allow_x86_rehearsal:
            abi_machines["x86_64"] = 62
        found = set()
        with archive.open("base/assets/index.android.bundle") as js:
            if js.read(8) != bytes.fromhex("c61fbc03c103191f"):
                raise ValueError("Hermes bytecode is missing")
        for name in archive.namelist():
            parts = name.split("/")
            if len(parts) != 4 or parts[1] != "lib" or not name.endswith(".so"):
                continue
            abi = parts[2]
            if abi not in abi_machines:
                raise ValueError(f"Unexpected native library {name}")
            found.add(abi)
            print(f"{name} minimum LOAD alignment {check_library(archive, name, abi_machines[abi])}")
        if found != set(abi_machines):
            raise ValueError(f"Missing native ABI. Found {sorted(found)}")


if __name__ == "__main__":
    main()
