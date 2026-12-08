import tempfile
import unittest
from pathlib import Path

import rustbucket


class SkillUrlTest(unittest.TestCase):
    def test_converts_github_blob_to_raw(self):
        url = rustbucket.normalize_url(
            "https://github.com/OpenHands/extensions/blob/main/skills/code-review/SKILL.md"
        )
        self.assertEqual(
            url,
            "https://raw.githubusercontent.com/OpenHands/extensions/main/skills/code-review/SKILL.md",
        )

    def test_rejects_plain_http(self):
        with self.assertRaises(SystemExit):
            rustbucket.normalize_url("http://raw.githubusercontent.com/a/SKILL.md")

    def test_rejects_local_hosts(self):
        with self.assertRaises(SystemExit):
            rustbucket.normalize_url("https://127.0.0.1/SKILL.md")

    def test_rejects_other_hosts(self):
        with self.assertRaises(SystemExit):
            rustbucket.normalize_url("https://example.com/SKILL.md")


class SkillNameTest(unittest.TestCase):
    def test_uses_frontmatter(self):
        body = "---\nname: code-review\ndescription: x\n---\n# Anything\n"
        self.assertEqual(
            rustbucket.skill_name(body, "https://raw.githubusercontent.com/a/b/SKILL.md"),
            "code-review",
        )

    def test_uses_heading(self):
        body = "# Android Reviewer\n\nReview Android changes.\n"
        self.assertEqual(
            rustbucket.skill_name(body, "https://raw.githubusercontent.com/a/b/SKILL.md"),
            "android-reviewer",
        )


class FallbackSearchTest(unittest.TestCase):
    def test_finds_matching_line(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "Main.kt").write_text("fun main() { println(\"hello\") }\n")
            self.assertEqual(rustbucket.fallback_search(root, "println hello"), 0)

    def test_reports_no_match(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "Main.kt").write_text("fun main() = Unit\n")
            self.assertEqual(rustbucket.fallback_search(root, "nonexistent"), 1)


if __name__ == "__main__":
    unittest.main()
