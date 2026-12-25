#!/usr/bin/python3
"""Prints the path of every file under the given folders that holds one of the patterns (IKE-290, H6).

    find-copies.py <patterns file> <not searched file> <path to leave out>... -- <folder>...

For updater-key-password.sh --finish. It reads files in blocks: grep reads line by line, and a disk image has "lines" of many GB.
Prints paths only, never content. Exit code 0 only when the whole search was done.
"""
import errno
import os
import stat
import sys
import time

BLOCK = 8 << 20
LARGE = 1 << 30
DATALESS = 0x40000000  # SF_DATALESS: the content is in the cloud only, and reading it would download it


def next_data(fd, at):
    """Where the next bytes are at or after `at`, None when only a hole is left."""
    try:
        return os.lseek(fd, at, os.SEEK_DATA)
    except OSError as e:
        if e.errno == errno.ENXIO:
            return None
        return os.lseek(fd, at, os.SEEK_SET)  # a volume that does not know holes


def holds(path, patterns):
    keep = max(map(len, patterns)) - 1
    with open(path, "rb", buffering=0) as f:
        fd, at, tail = f.fileno(), 0, b""
        st = os.fstat(fd)
        # Only a large file is asked for its holes (a disk image of 40 GB may hold 4 GB). Never a file that macOS keeps
        # compressed: it answers that it is one hole.
        sparse = st.st_size >= LARGE and not getattr(st, "st_flags", 0) & stat.UF_COMPRESSED
        while True:
            if sparse:
                data = next_data(fd, at)
                if data is None:
                    return False
                if data != at:
                    at, tail = data, b""
            block = f.read(BLOCK)
            if not block:
                return False
            at += len(block)
            tail += block
            if any(p in tail for p in patterns):
                return True
            tail = tail[-keep:]


def search(roots, patterns, leave_out, on_hit, on_skipped, on_file=lambda path: None):
    todo = list(roots)
    while todo:
        path = todo.pop()
        if path in leave_out:
            continue
        try:
            st = os.lstat(path)
            if getattr(st, "st_flags", 0) & DATALESS:
                on_skipped(path, "in the cloud only")
            elif stat.S_ISDIR(st.st_mode):
                todo.extend(os.path.join(path, name) for name in os.listdir(path))
            elif stat.S_ISREG(st.st_mode):
                on_file(path)
                if holds(path, patterns):
                    on_hit(path)
        except OSError as e:
            if e.errno not in (errno.ENOENT, errno.ENOTDIR):  # gone since the folder was listed
                on_skipped(path, e.strerror)


def main(argv):
    split = argv.index("--")
    with open(argv[0], "rb") as f:
        patterns = [line for line in f.read().split(b"\n") if line]
    if not patterns or min(map(len, patterns)) < 16:
        sys.exit("no usable patterns")
    leave_out = {os.fsencode(os.path.realpath(p)) for p in argv[2:split]}
    roots = [os.fsencode(os.path.realpath(p)) for p in argv[split + 1 :]]
    count, shown = 0, time.monotonic()

    def progress(path):
        nonlocal count, shown
        count += 1
        if time.monotonic() - shown >= 5:
            shown = time.monotonic()
            print("  %d files, now in %s" % (count, os.fsdecode(os.path.dirname(path))[:90]), file=sys.stderr, flush=True)

    with open(argv[1], "wb") as skipped:
        search(
            roots,
            patterns,
            leave_out,
            lambda path: (sys.stdout.buffer.write(path + b"\n"), sys.stdout.buffer.flush()),
            lambda path, why: skipped.write(b"%s: %s\n" % (why.encode(), path)),
            progress,
        )
    print("  %d files searched" % count, file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1:])
