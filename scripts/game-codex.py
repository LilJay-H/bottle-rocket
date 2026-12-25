"""Start a Bottle Rocket Codex process with unrelated personal skills hidden."""
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PERSONAL = Path.home() / ".agents" / "skills"
HIDE = """
ads-pta-homework dingtalk-export-basic dingtalk-read gaitong-homework
gzh-design meeting-digest opencli-adapter-author opencli-autofix pptx
puwu-homework storage-analyzer wechat-export-basic wechat-read weread-skills zju
""".split()

paths = [(PERSONAL / name / "SKILL.md").resolve() for name in HIDE]
entries = ["{path='" + p.as_posix() + "',enabled=false}" for p in paths if p.is_file()]
codex = shutil.which("codex")
if not codex:
    sys.exit("Codex CLI not found")
args = ["-c", "skills.config=[" + ",".join(entries) + "]"] if entries else []
sys.exit(subprocess.call([codex, *args, *sys.argv[1:]], cwd=ROOT))
