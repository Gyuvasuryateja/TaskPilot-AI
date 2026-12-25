import unittest

from main import AgentInput, matches_script, reply_language, script_language, TranslationInput, SpeechInput
from language_smoke import SAMPLES


class LanguageTests(unittest.TestCase):
    def test_native_scripts(self):
        for code, text in SAMPLES.items():
            with self.subTest(code=code):
                if code == "en-IN":
                    self.assertIsNone(script_language(text))
                elif code == "mr-IN":
                    self.assertEqual(script_language(text), "hi-IN")
                    self.assertTrue(matches_script(text, code))
                else:
                    self.assertEqual(script_language(text), code)

    def test_explicit_languages_are_accepted(self):
        for code, text in SAMPLES.items():
            with self.subTest(code=code):
                self.assertEqual(reply_language(AgentInput(message=text, response_language=code)), code)
                self.assertEqual(SpeechInput(text=text, language=code).language, code)
                self.assertEqual(TranslationInput(text=text, target=code).target, code)

    def test_marathi_can_override_shared_script(self):
        self.assertEqual(reply_language(AgentInput(message=SAMPLES["mr-IN"], response_language="mr-IN")), "mr-IN")


if __name__ == "__main__":
    unittest.main()
