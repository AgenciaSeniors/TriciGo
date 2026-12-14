"""Builds the rolled-back production probe of 00745 from prod-probe.template.sql.

    python supabase/tests/00745/make-prod-probe.py prod  <out.sql>   # QA Moto and QA Auto
    python supabase/tests/00745/make-prod-probe.py local <out.sql>   # the scaffold's Daniel and Dino

The migration goes in byte for byte from git (HEAD), with its md5: the probe refuses a text that
did not arrive whole. The output is not committed (it is the migration plus the template).
"""
import hashlib
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = Path(subprocess.run(["git", "-C", str(HERE), "rev-parse", "--show-toplevel"],
                           capture_output=True, text=True, check=True).stdout.strip())
MIG = "supabase/migrations/00745_multi_vehicle_drivers.sql"

ACCOUNTS = {
    # QA Moto and QA Auto (CLAUDE.md, "Rondas de prueba en el emulador"): test accounts, offline.
    "prod": dict(MOTO_USER="defc7431-e647-4f66-972d-468416624750", MOTO_DP="2cde9fb0-8d2c-4a4d-9d3f-5310a3771a3f",
                 AUTO_USER="49d106b1-a128-4a3f-821d-7017a8d93e80", AUTO_DP="2d148ee0-9080-4df2-a45e-d8938ef070c8"),
    # The scaffold's Daniel (moto) and Dino (Confort).
    "local": dict(MOTO_USER="a0000000-0000-4000-8000-000000000011", MOTO_DP="b0000000-0000-4000-8000-000000000001",
                  AUTO_USER="a0000000-0000-4000-8000-000000000016", AUTO_DP="b0000000-0000-4000-8000-000000000006"),
}


def main() -> None:
    if len(sys.argv) != 3 or sys.argv[1] not in ACCOUNTS:
        sys.exit(__doc__)
    mig = subprocess.run(["git", "-C", str(ROOT), "show", f"HEAD:{MIG}"], capture_output=True, check=True).stdout
    if b"\r" in mig or b"$m745$" in mig or b"$probe$" in mig:
        sys.exit("the migration has a CR or one of the probe's quote tags")
    text = mig.decode("utf-8")
    out = (HERE / "prod-probe.template.sql").read_text(encoding="utf-8")
    if out.count("@@MIG@@") != 1:
        sys.exit("the template must have @@MIG@@ once")
    for key, value in ACCOUNTS[sys.argv[1]].items():
        out = out.replace(f"@@{key}@@", value)
    out = out.replace("@@MIG_MD5@@", hashlib.md5(mig).hexdigest()).replace("@@MIG@@", text)
    if "@@" in out.replace(text, ""):
        sys.exit("a placeholder was left")
    Path(sys.argv[2]).write_bytes(out.encode("utf-8"))
    print(f"{sys.argv[2]}: {len(out)} characters, migration md5 {hashlib.md5(mig).hexdigest()}")


if __name__ == "__main__":
    main()
