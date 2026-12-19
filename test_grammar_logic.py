"""grammar_logic 单元测试：AI 返回的英文纠错建议，哪些能交给前端。"""
import json
import unittest

from grammar_logic import parse_grammar_issues

TEXT = "real life的体验真的有那么重要吗,你可以pay for other to do that.人类的大脑的rewdaarding system彻底关闭,"


def raw(*issues):
    return json.dumps({"issues": list(issues)}, ensure_ascii=False)


def issue(original, suggestion, reason="拼写"):
    return {"original": original, "suggestion": suggestion, "reason": reason}


class TestParseGrammarIssues(unittest.TestCase):
    def test_keeps_valid_fixes(self):
        got = parse_grammar_issues(raw(issue("rewdaarding", "rewarding"),
                                       issue("pay for other", "pay others", "复数")), TEXT)
        self.assertEqual([i["suggestion"] for i in got], ["rewarding", "pay others"])
        self.assertEqual(got[1]["reason"], "复数")

    def test_strips_code_fence(self):
        fenced = "```json\n" + raw(issue("rewdaarding", "rewarding")) + "\n```"
        self.assertEqual(len(parse_grammar_issues(fenced, TEXT)), 1)

    def test_empty_list_is_fine(self):
        self.assertEqual(parse_grammar_issues(raw(), TEXT), [])

    def test_drops_span_not_in_text(self):
        self.assertEqual(parse_grammar_issues(raw(issue("rewarding systm", "rewarding system")), TEXT), [])

    def test_drops_ambiguous_span(self):
        text = "is he alive? is he?"
        self.assertEqual(parse_grammar_issues(raw(issue("is he", "Is he")), text), [])

    def test_never_touches_chinese(self):
        got = parse_grammar_issues(raw(issue("真的有那么重要吗", "真的那么重要吗"),
                                       issue("rewdaarding", "rewarding系统")), TEXT)
        self.assertEqual(got, [])

    def test_drops_no_op_and_malformed(self):
        got = parse_grammar_issues(raw(issue("rewdaarding", "rewdaarding"),
                                       {"original": "rewdaarding"},
                                       "rewdaarding",
                                       issue("", "x")), TEXT)
        self.assertEqual(got, [])

    def test_dedupes_and_trims_reason(self):
        got = parse_grammar_issues(raw(issue("rewdaarding", "rewarding", "拼" * 80),
                                       issue("rewdaarding", "rewarding")), TEXT)
        self.assertEqual(len(got), 1)
        self.assertLessEqual(len(got[0]["reason"]), 40)

    def test_bad_json_raises(self):
        with self.assertRaises(ValueError):
            parse_grammar_issues("not json", TEXT)
        with self.assertRaises(ValueError):
            parse_grammar_issues(json.dumps(["x"]), TEXT)


if __name__ == "__main__":
    unittest.main()
