"""英文纠错：AI 返回结果的校验。纯函数，便于单测。

AI 的建议只会被前端「画下划线」，她点了才改。即便如此，交给前端之前也要筛干净：
每条必须能在原文里**唯一**定位，而且不能碰任何中文——这两条兜底，
AI 胡说也伤不到稿子。
"""
import json
import re

CJK_RE = re.compile(r"[一-鿿㐀-䶿　-〿＀-￯]")
MAX_ISSUES = 20
MAX_SPAN = 200
MAX_REASON = 40


def parse_grammar_issues(raw: str, text: str) -> list[dict]:
    """解析 AI 输出的 {"issues": [...]}，只留下能安全交给前端的条目。

    JSON 本身坏掉抛 ValueError；单条不合格就静默丢掉（其余照常用）。
    """
    raw = raw.strip()
    if raw.startswith("```"):
        raw = "\n".join(raw.splitlines()[1:-1])
    data = json.loads(raw)          # json.JSONDecodeError 是 ValueError 的子类
    if not isinstance(data, dict) or not isinstance(data.get("issues"), list):
        raise ValueError("expected {\"issues\": [...]}")

    out, seen = [], set()
    for item in data["issues"]:
        if not isinstance(item, dict):
            continue
        original, suggestion = item.get("original"), item.get("suggestion")
        reason = item.get("reason") if isinstance(item.get("reason"), str) else ""
        if not isinstance(original, str) or not isinstance(suggestion, str):
            continue
        if not original.strip() or original == suggestion or len(original) > MAX_SPAN:
            continue
        if CJK_RE.search(original) or CJK_RE.search(suggestion):
            continue                 # 只改英文，中文一个字都不碰
        if text.count(original) != 1:
            continue                 # 找不到或有歧义：宁可不报
        if original in seen:
            continue
        seen.add(original)
        out.append({"original": original, "suggestion": suggestion,
                    "reason": reason.strip()[:MAX_REASON]})
        if len(out) >= MAX_ISSUES:
            break
    return out
