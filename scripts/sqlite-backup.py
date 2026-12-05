#!/usr/bin/env python3
"""Copy a Muna SQLite database, including committed WAL frames, to a new file."""

import argparse
from contextlib import closing
import os
from pathlib import Path
import sqlite3
import tempfile


def copy_database(source, destination):
    required = {"users", "organisations", "memberships", "assessments", "assessment_attempts"}
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp_dir:
        snapshot = Path(temp_dir) / "snapshot.sqlite"
        with (
            closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as original,
            closing(sqlite3.connect(snapshot)) as backup,
        ):
            os.chmod(snapshot, 0o600)
            original.backup(backup)
            if backup.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("SQLite integrity check failed")
            tables = {row[0] for row in backup.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
            if not required <= tables:
                raise ValueError("Source is missing Muna tables: " + ", ".join(sorted(required - tables)))
        os.link(snapshot, destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        copy_database(args.source, args.destination)
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.exit(1, f"Backup failed: {error}\n")
    print(f"Verified SQLite copy written to {args.destination}")
