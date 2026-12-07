import unittest
from unittest import mock

from app import ai


class ThinkingCapabilityTests(unittest.TestCase):
    def setUp(self):
        with ai._THINKING_CAPABILITY_CACHE_LOCK:
            ai._THINKING_CAPABILITY_CACHE.clear()

    def test_probe_uses_larger_budget_and_confirms_reasoning(self):
        meta = {
            "content": "1",
            "reasoning_content": "先理解问题，再回复 1。",
            "usage": {},
        }
        with mock.patch.object(ai, "_post_chat", return_value=meta) as post:
            result = ai.thinking_capability("key", "https://api.example.com", "model")

        self.assertTrue(result["available"])
        self.assertEqual("深度思考已确认生效", result["reason"])
        self.assertEqual(256, post.call_args.kwargs["max_tokens"])
        self.assertTrue(post.call_args.kwargs["thinking"])

    def test_http_200_without_reasoning_is_still_available(self):
        meta = {"content": "1", "reasoning_content": "", "usage": {}}
        with mock.patch.object(ai, "_post_chat", return_value=meta):
            result = ai.thinking_capability("key", "https://api.example.com", "model")

        self.assertTrue(result["available"])
        self.assertNotIn("degraded", result)
        self.assertEqual(
            "接口接受深度思考参数（未返回思考过程，但可用）",
            result["reason"],
        )

    def test_explicit_capability_error_is_unavailable(self):
        error = ai.ModelCapabilityError(
            "当前模型或接口不支持深度思考（HTTP 400）：参数非法",
            status_code=400,
        )
        with mock.patch.object(ai, "_post_chat", side_effect=error):
            result = ai.thinking_capability("key", "https://api.example.com", "model")

        self.assertFalse(result["available"])
        self.assertIn("HTTP 400", result["reason"])
        self.assertIn("参数非法", result["reason"])

    def test_5xx_is_available_but_degraded(self):
        error = ai.ModelHTTPError("模型接口返回 HTTP 503：维护中", status_code=503)
        with mock.patch.object(ai, "_post_chat", side_effect=error):
            result = ai.thinking_capability("key", "https://api.example.com", "model")

        self.assertTrue(result["available"])
        self.assertTrue(result["degraded"])
        self.assertIn("暂时没探测成功，仍可尝试", result["reason"])

    def test_wrong_key_is_available_but_degraded(self):
        error = ai.ModelHTTPError(
            "AI Key 无效或没有调用权限（HTTP 401）",
            status_code=401,
        )
        with mock.patch.object(ai, "_post_chat", side_effect=error):
            result = ai.thinking_capability("wrong-key", "https://api.example.com", "model")

        self.assertTrue(result["available"])
        self.assertTrue(result["degraded"])
        self.assertNotIn("wrong-key", result["reason"])

    def test_successful_probe_is_cached(self):
        meta = {"content": "1", "reasoning_content": "推理", "usage": {}}
        with mock.patch.object(ai, "_post_chat", return_value=meta) as post:
            first = ai.thinking_capability("key", "https://api.example.com", "model")
            second = ai.thinking_capability("key", "https://api.example.com", "model")

        self.assertEqual(first, second)
        post.assert_called_once()

    def test_cached_probe_expires_after_ten_minutes(self):
        meta = {"content": "1", "reasoning_content": "推理", "usage": {}}
        cache_key = ai._thinking_cache_key(
            "key",
            "https://api.example.com",
            "model",
        )
        with mock.patch.object(ai, "_post_chat", return_value=meta) as post:
            ai.thinking_capability("key", "https://api.example.com", "model")
            with ai._THINKING_CAPABILITY_CACHE_LOCK:
                cached_at, result = ai._THINKING_CAPABILITY_CACHE[cache_key]
                ai._THINKING_CAPABILITY_CACHE[cache_key] = (
                    cached_at - ai.THINKING_CAPABILITY_TTL,
                    result,
                )
            ai.thinking_capability("key", "https://api.example.com", "model")

        self.assertEqual(2, post.call_count)


if __name__ == "__main__":
    unittest.main()
