"""Run the real display-control restore logic against a deterministic Host."""
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import unittest

SDK = Path(__file__).resolve().parents[1]
CC = os.environ.get("CC", "cc")


@unittest.skipUnless(shutil.which(CC), "native C compiler required")
class DisplayControlTests(unittest.TestCase):
    def test_restore(self):
        with tempfile.TemporaryDirectory(prefix="display-control-test-") as folder:
            exe = Path(folder) / ("test.exe" if os.name == "nt" else "test")
            subprocess.run([CC, "-std=c11", "-Wall", "-Wextra", "-Werror",
                            *shlex.split(os.environ.get("CFLAGS", "")),
                            "-I", str(SDK / "include"),
                            str(SDK / "tests/test_display_control.c"), "-o", str(exe)], check=True)
            subprocess.run([str(exe)], check=True)


if __name__ == "__main__":
    unittest.main()
