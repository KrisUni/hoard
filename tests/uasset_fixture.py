"""Minimal editor-saved package headers for tests, written field by field after FPackageFileSummary::Serialize
(the same order uasset.py reads). Only the summary and name table are real; there are no exports."""
import struct

TAG = 0x9E2A83C1


def _fstr(text):
    if not text:
        return struct.pack("<i", 0)
    try:
        raw = text.encode("ascii") + b"\0"
        return struct.pack("<i", len(raw)) + raw
    except UnicodeEncodeError:
        raw = text.encode("utf-16-le") + b"\0\0"
        return struct.pack("<i", -(len(raw) // 2)) + raw


def package(names, *, package_name="/Game/Maps/Level", ue4=522, ue5=1009, legacy=-8):
    """A package whose name table holds `names`. ue5 >= 1016 writes the UE 5.6+ layout (saved hash, legacy -9)."""
    out = bytearray()
    i32 = lambda v: out.extend(struct.pack("<i", v))
    out.extend(struct.pack("<I", TAG))
    i32(legacy)
    if legacy != -4:
        i32(864)                           # legacy UE3 version
    i32(ue4)
    if legacy <= -8:
        i32(ue5)
    i32(0)                                 # licensee
    if ue5 >= 1016:
        out.extend(b"\0" * 20)
        i32(0)                             # TotalHeaderSize
    i32(0)                                 # custom versions (legacy <= -6: 20 bytes each)
    if ue5 < 1016:
        i32(0)                             # TotalHeaderSize
    out.extend(_fstr(package_name))
    i32(0)                                 # package flags
    name_count_at = len(out)
    i32(0); i32(0)                         # NameCount, NameOffset (patched below)
    if ue5 >= 1008:
        out.extend(b"\0" * 8)
    if ue4 >= 516:
        out.extend(_fstr(""))
    if ue4 >= 459:
        out.extend(b"\0" * 8)
    out.extend(b"\0" * 16)                 # exports, imports
    if ue5 >= 1015:
        out.extend(b"\0" * 16)
    if ue5 >= 1014:
        out.extend(b"\0" * 4)
    out.extend(b"\0" * 4)                  # DependsOffset
    if ue4 >= 384:
        out.extend(b"\0" * 8)
    if ue4 >= 510:
        out.extend(b"\0" * 4)
    i32(0)                                 # thumbnail table: none
    if ue5 >= 1018:
        out.extend(b"\0" * 8)
    if ue5 < 1016:
        out.extend(b"\0" * 16)             # Guid
    if ue4 >= 518:
        out.extend(b"\0" * 16)
    if 518 <= ue4 < 520:
        out.extend(b"\0" * 16)
    i32(0)                                 # generations
    for _ in range(2 if ue4 >= 444 else 1):
        out.extend(b"\0" * 10)
        out.extend(_fstr("++UE5+Release-5.4"))
    i32(0)                                 # CompressionFlags
    i32(0)                                 # compressed chunks
    i32(0)                                 # PackageSource
    i32(0)                                 # additional packages to cook
    if legacy > -7:
        i32(0)
    i32(0)                                 # asset registry: none
    offset = len(out)
    for name in names:
        out.extend(_fstr(name))
        if ue4 >= 504:
            out.extend(b"\0" * 4)
    struct.pack_into("<ii", out, name_count_at, len(names), offset)
    return bytes(out)
