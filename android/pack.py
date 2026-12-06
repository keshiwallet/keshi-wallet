#!/usr/bin/env python3
"""Packs the Keshi APK from the shell (android/shell) and the wallet's screens (dist/android/www).

    pack.py shell-dir www-dir version out.apk

The shell is the app's Android part exactly as published in Keshi 1.0.5 for Android: its code (classes.dex),
its resources and its manifest. Only two values of the manifest change, versionName and versionCode, and one
resource: the name under the icon, "Keshi Wallet" since 1.0.8 (it was "Keshi").
resources.arsc, images and fonts are stored uncompressed on a 4-byte boundary, as Android requires of apps
targeting Android 11 and later; everything else is deflated. The result is what `zipalign -p 4` would give,
so the package is ready to be signed (APK signature scheme v2 and v3)."""
import os
import struct
import sys
import zipfile

shell, www, version, out = sys.argv[1:5]
ALIGN = 4
LABEL = "Keshi Wallet"


def manifest(data: bytes, version: str) -> bytes:
    """versionName and versionCode, in place. The name keeps its length (1.0.5 -> 1.0.8), so nothing moves."""
    old = "1.0.5".encode("utf-16le")
    new = version.encode("utf-16le")
    if len(new) != len(old) or data.count(old) != 1:
        raise SystemExit("manifest: the version name cannot be written in place")
    data = data.replace(old, new)
    a, b, c = (int(x) for x in version.split("."))
    code = a * 10000 + b * 100 + c
    was = struct.pack("<HBBI", 8, 0, 0x10, 10005)  # the typed value of android:versionCode in the 1.0.5 shell
    if data.count(was) != 1:
        raise SystemExit("manifest: versionCode not found exactly once")
    return data.replace(was, struct.pack("<HBBI", 8, 0, 0x10, code))


def resources(data: bytes, label: str) -> bytes:
    """The app's name (string 0 of the table's string pool, "Keshi" in the shell) becomes `label`. The pool is
    written again with the same strings in the same order, so every reference to them stays right; only its size
    and the table's size change. The 1.0.5 pool is UTF-8 with no styles: anything else stops the build."""
    t, hs, size = struct.unpack_from("<HHI", data, 0)
    if t != 2 or size != len(data):
        raise SystemExit("resources: not a resource table")
    o = hs
    pt, phs, psize = struct.unpack_from("<HHI", data, o)
    count, styles, flags, strings_at, styles_at = struct.unpack_from("<IIIII", data, o + 8)
    if pt != 1 or styles or styles_at or not flags & 0x100:
        raise SystemExit("resources: unexpected string pool")
    offsets = struct.unpack_from("<%dI" % count, data, o + phs)
    texts = []
    for x in offsets:
        p = o + strings_at + x
        n = data[p]; p += 1
        if n & 0x80:
            p += 1
        m = data[p]; p += 1
        if m & 0x80:
            m = ((m & 0x7F) << 8) | data[p]; p += 1
        texts.append(data[p:p + m].decode("utf-8"))
    if texts[0] != "Keshi":
        raise SystemExit("resources: the app name is not where it was in 1.0.5")
    texts[0] = label

    def enc(s: str) -> bytes:
        b = s.encode("utf-8")
        if len(s) > 127 or len(b) > 127:
            raise SystemExit("resources: string too long for this packer")
        return bytes([len(s), len(b)]) + b + b"\x00"

    blobs, offs, at = [], [], 0
    for s_ in texts:
        e = enc(s_)
        offs.append(at)
        blobs.append(e)
        at += len(e)
    body = b"".join(blobs)
    body += b"\x00" * (-len(body) % 4)
    new_strings_at = phs + 4 * count
    pool = struct.pack("<HHI", 1, phs, new_strings_at + len(body)) + struct.pack("<IIIII", count, 0, flags, new_strings_at, 0)
    pool += data[o + 28:o + phs]  # nothing between the fields above and the offsets in 1.0.5, kept as it is anyway
    pool += struct.pack("<%dI" % count, *offs) + body
    rest = data[o + psize:]
    return struct.pack("<HHI", 2, hs, hs + len(pool) + len(rest)) + data[8:hs] + pool + rest


def write(zf, name, data):
    stored = name == "resources.arsc" or name.endswith((".png", ".woff2"))
    info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED
    info.external_attr = 0o100644 << 16
    if stored:
        # Pad the local header so the data starts on a 4-byte boundary (zipalign's own extra-field record, id 0xd935).
        here = zf.fp.tell()
        header = 30 + len(name.encode("utf-8"))
        pad = (-(here + header)) % ALIGN
        if pad:
            total = pad + ALIGN  # an extra field is at least 4 bytes long
            info.extra = b"\x35\xd9" + (total - 4).to_bytes(2, "little") + b"\x00" * (total - 4)
            if (here + header + len(info.extra)) % ALIGN:
                raise SystemExit("alignment error")
    zf.writestr(info, data)


def tree(root):
    for base, dirs, files in os.walk(root):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(base, f)
            yield os.path.relpath(p, root).replace(os.sep, "/"), p


with zipfile.ZipFile(out, "w", allowZip64=False) as zf:
    write(zf, "AndroidManifest.xml", manifest(open(os.path.join(shell, "AndroidManifest.xml"), "rb").read(), version))
    write(zf, "resources.arsc", resources(open(os.path.join(shell, "resources.arsc"), "rb").read(), LABEL))
    for rel, p in tree(os.path.join(shell, "res")):
        write(zf, "res/" + rel, open(p, "rb").read())
    write(zf, "classes.dex", open(os.path.join(shell, "classes.dex"), "rb").read())
    for rel, p in tree(www):
        write(zf, "assets/www/" + rel, open(p, "rb").read())

with zipfile.ZipFile(out) as z:
    for i in z.infolist():
        if i.compress_type == 0 and (i.header_offset + 30 + len(i.filename.encode()) + len(i.extra)) % ALIGN:
            raise SystemExit("not aligned: " + i.filename)
print(out, os.path.getsize(out), "bytes")
