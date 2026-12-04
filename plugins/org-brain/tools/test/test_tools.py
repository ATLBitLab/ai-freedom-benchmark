"""Tests for the brain filing tools. Run: python3 -m unittest discover plugins/org-brain/tools/test

Uses a synthetic redactions file (never the real one) and temp brain checkouts.
"""
import json, os, subprocess, sys, tempfile, threading, unittest
from unittest import mock

TOOLS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, TOOLS)
import file_source as fs  # noqa: E402

SECRET_NAME = "Zephyrine Quillfeather"  # synthetic detail covered by the test rules
RULES = {"names": {"a" * 64: "Contributor A", "b" * 64: "sbddesign"}, "carve_out": ["b" * 64],
         "personal": [[SECRET_NAME, "[name removed]"]]}
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
PDF = b"%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n"

def run(*args, env=None):
    return subprocess.run([sys.executable, *args], capture_output=True, text=True, env=env)

class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = os.path.join(self.tmp.name, "brain")
        os.makedirs(self.repo)
        subprocess.run(["git", "init", "-q", self.repo], check=True)
        self.rules = os.path.join(self.tmp.name, "rules.json")
        json.dump(RULES, open(self.rules, "w"))
        self.env = {**os.environ, "BRAIN_REDACTIONS": self.rules}

    def tearDown(self):
        self.tmp.cleanup()

    def raw_dirs(self):
        return sorted(os.listdir(os.path.join(self.repo, "raw"))) if os.path.isdir(os.path.join(self.repo, "raw")) else []

    def published_text(self):
        out = []
        for d in self.raw_dirs():
            for f in os.listdir(os.path.join(self.repo, "raw", d)):
                out.append(open(os.path.join(self.repo, "raw", d, f), encoding="utf-8", errors="replace").read())
        return "\n".join(out)

META = {"title": "T", "type": "note", "author": "sbddesign", "created": "2026-12-03T00:00Z", "origin": "test"}

class CaptureThread(Base):
    def capture(self, msgs, **kw):
        tj = os.path.join(self.tmp.name, "t.json")
        json.dump(msgs, open(tj, "w"))
        args = [os.path.join(TOOLS, "capture_thread.py"), self.repo, tj,
                "--title", kw.get("title", "A thread"), "--channel-name", kw.get("channel", "test-channel"),
                "--added-by", kw.get("added_by", "BOLTy - Creative")]
        return run(*args, env=self.env)

    def test_detail_only_in_metadata_is_screened(self):
        msgs = [{"id": "1" * 64, "pubkey": "b" * 64, "created_at": 1796300000, "content": "plain body"}]
        r = self.capture(msgs, title=f"Notes from {SECRET_NAME}", channel=f"{SECRET_NAME} chat",
                         added_by=f"{SECRET_NAME}'s agent")
        self.assertEqual(r.returncode, 0, r.stderr)
        text = self.published_text()
        self.assertNotIn(SECRET_NAME, text)
        meta = json.load(open(os.path.join(self.repo, "raw", self.raw_dirs()[0], "meta.json")))
        self.assertTrue(meta["redacted"])
        self.assertIn("personal details removed", meta["note"])
        self.assertNotIn("nothing removed", meta["note"])

    def test_links_and_author_labels(self):
        body = ("see buzz://message?channel=x&id=" + "c" * 64 + " and "
                "![shot.png](<https://relay.example/media/" + "d" * 64 + ".png>)")
        msgs = [{"id": "1" * 64, "pubkey": "a" * 64, "created_at": 1796300000, "content": body}]
        r = self.capture(msgs)
        self.assertEqual(r.returncode, 0, r.stderr)
        text = self.published_text()
        self.assertNotIn("buzz://message", text)
        self.assertNotIn("/media/", text)
        self.assertIn("[attachment not filed: shot.png]", text)
        meta = json.load(open(os.path.join(self.repo, "raw", self.raw_dirs()[0], "meta.json")))
        self.assertNotIn("author_pubkey", meta)  # not in the carve-out
        self.assertEqual(meta["author"], "Contributor A")

class FileSourceCLI(Base):
    def cli(self, path, *extra):
        return run(os.path.join(TOOLS, "file_source.py"), self.repo, path, "--title", "T", "--type", "note",
                   "--author", "sbddesign", "--created", "2026-12-03", "--origin", "test", *extra, env=self.env)

    def test_refuses_unscreened_metadata(self):
        p = os.path.join(self.tmp.name, "n.md"); open(p, "w").write("fine\n")
        r = self.cli(p, "--note", f"from {SECRET_NAME}")
        self.assertEqual(r.returncode, 3)
        self.assertIn("note", r.stderr)
        self.assertEqual(self.raw_dirs(), [])

    def test_refuses_unscreened_text(self):
        p = os.path.join(self.tmp.name, "n.md"); open(p, "w").write(f"hi {SECRET_NAME}\n")
        self.assertEqual(self.cli(p).returncode, 3)
        self.assertEqual(self.raw_dirs(), [])

    def test_refuses_pdf(self):
        p = os.path.join(self.tmp.name, "a.pdf"); open(p, "wb").write(PDF)
        r = self.cli(p)
        self.assertEqual(r.returncode, 1, r.stderr)
        self.assertIn("REFUSED", r.stderr)
        self.assertEqual(self.raw_dirs(), [])

    def test_refuses_unscreened_filename_only(self):
        p = os.path.join(self.tmp.name, "n.md"); open(p, "w").write("fine\n")
        r = self.cli(p, "--name", f"{SECRET_NAME}.md")
        self.assertEqual(r.returncode, 3, r.stderr)
        self.assertIn("filename", r.stderr)
        self.assertEqual(self.raw_dirs(), [])
        q = os.path.join(self.tmp.name, f"notes {SECRET_NAME}.md"); open(q, "w").write("fine\n")
        self.assertEqual(self.cli(q).returncode, 3)  # input basename, no --name
        self.assertEqual(self.raw_dirs(), [])

    def test_unsafe_name(self):
        p = os.path.join(self.tmp.name, "n.md"); open(p, "w").write("fine\n")
        for bad in ("../x.md", "a/b.md", "meta.json", ".hidden", "..", "x\n.md"):
            r = self.cli(p, "--name", bad)
            self.assertEqual(r.returncode, 1, bad)
        self.assertEqual(self.raw_dirs(), [])
        self.assertFalse(os.path.exists(os.path.join(self.tmp.name, "x.md")))

class FileSourceLib(Base):
    def test_admission(self):
        sid, new = fs.file_source(self.repo, "UTF-8 text: 白板 ✓\n".encode(), "note.md", dict(META))
        self.assertTrue(new)
        meta = json.load(open(os.path.join(self.repo, "raw", sid, "meta.json")))
        self.assertEqual(meta["mime"], "text/markdown")
        self.assertIn("supersedes", meta)
        self.assertNotIn("author_pubkey", meta)
        fs.file_source(self.repo, PNG, "img.png", {**META, "type": "image"})
        for data, name in ((PDF, "a.pdf"), (PDF, "a.txt"), (b"\xff\xfe\x00bin", "a.bin"), (b"a\x00b", "a.txt"),
                           (b"not png", "fake.png"), (b"x" * (fs.MAX_TEXT + 1), "big.txt")):
            with self.assertRaises(fs.Refused, msg=name):
                fs.file_source(self.repo, data, name, dict(META))
        self.assertEqual(len(self.raw_dirs()), 2)

    def test_duplicate_and_collision(self):
        sid, new = fs.file_source(self.repo, b"same\n", "a.md", dict(META))
        self.assertEqual(fs.file_source(self.repo, b"same\n", "b.md", dict(META)), (sid, False))
        mp = os.path.join(self.repo, "raw", sid, "meta.json")
        m = json.load(open(mp)); m["sha256"] = "0" * 64; json.dump(m, open(mp, "w"))
        with self.assertRaises(fs.Collision):
            fs.file_source(self.repo, b"same\n", "a.md", dict(META))

    def test_failed_write_leaves_nothing_and_retry_succeeds(self):
        with mock.patch.object(fs.json, "dump", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                fs.file_source(self.repo, b"retry me\n", "r.md", dict(META))
        self.assertEqual(self.raw_dirs(), [])  # no final dir, no temp dir
        sid, new = fs.file_source(self.repo, b"retry me\n", "r.md", dict(META))
        self.assertTrue(new)
        self.assertEqual(self.raw_dirs(), [sid])

    def test_simultaneous_identical_filings(self):
        results, errors = [], []
        barrier = threading.Barrier(8)
        real_rename = os.rename
        def slow_rename(a, b):
            barrier.wait(timeout=10)  # every filer has staged before any renames
            return real_rename(a, b)
        def go():
            try:
                results.append(fs.file_source(self.repo, b"race\n", "race.md", dict(META)))
            except Exception as e:  # pragma: no cover
                errors.append(e)
        with mock.patch.object(fs.os, "rename", slow_rename):
            ts = [threading.Thread(target=go) for _ in range(8)]
            [t.start() for t in ts]; [t.join() for t in ts]
        self.assertEqual(errors, [])
        self.assertEqual(len({sid for sid, _ in results}), 1)
        self.assertEqual(sum(new for _, new in results), 1)
        self.assertEqual(len(self.raw_dirs()), 1)  # temp dirs cleaned up

class BuildWiki(Base):
    def test_refuses_unscreened_draft(self):
        drafts = os.path.join(self.tmp.name, "drafts"); os.makedirs(drafts)
        open(os.path.join(drafts, "a.md"), "w").write(f"---\ntitle: A\nslug: a\nsummary: {SECRET_NAME}\n---\nBody [S:k]\n")
        keys = os.path.join(self.tmp.name, "keys.json"); json.dump({"k": "src-000000000000"}, open(keys, "w"))
        r = run(os.path.join(TOOLS, "build_wiki.py"), drafts, keys, self.repo, env=self.env)
        self.assertEqual(r.returncode, 3)
        self.assertFalse(os.path.exists(os.path.join(self.repo, "wiki", "a.md")))

    def test_refuses_unscreened_filename_only(self):
        drafts = os.path.join(self.tmp.name, "drafts"); os.makedirs(drafts)
        open(os.path.join(drafts, "ok.md"), "w").write("---\ntitle: A\nslug: ok\nsummary: s\n---\nBody [S:k]\n")
        open(os.path.join(drafts, f"{SECRET_NAME}.md"), "w").write("---\ntitle: B\nslug: b\nsummary: s\n---\nBody [S:k]\n")
        keys = os.path.join(self.tmp.name, "keys.json"); json.dump({"k": "src-000000000000"}, open(keys, "w"))
        r = run(os.path.join(TOOLS, "build_wiki.py"), drafts, keys, self.repo, env=self.env)
        self.assertEqual(r.returncode, 3, r.stderr)
        self.assertNotIn(SECRET_NAME, r.stderr)
        self.assertFalse(os.path.exists(os.path.join(self.repo, "wiki")))

if __name__ == "__main__":
    unittest.main()
