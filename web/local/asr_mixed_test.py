import unittest
import numpy as np

from asr_mixed import SAMPLE_RATE, choose_language, split_regions

class MixedLanguageTests(unittest.TestCase):
    def test_independent_language_scope(self):
        self.assertEqual(choose_language({"fr": .9, "ja": .05}), "fr")
        self.assertEqual(choose_language({"ja": .9, "ko": .08}), "ja")
        self.assertEqual(choose_language({"en": .8, "ko": .15, "zh": .05}, ["ko", "zh", "fr", "ja"]), "ko")

    def test_regions_nonoverlapping_and_cover_speech(self):
        audio = np.ones(SAMPLE_RATE * 12, dtype=np.float32) * .1
        regions = [[SAMPLE_RATE, SAMPLE_RATE * 5], [SAMPLE_RATE * 6, SAMPLE_RATE * 10]]
        parts = split_regions(audio, regions)
        self.assertGreater(len(parts), 2)
        for (start,end),(next_start,next_end) in zip(parts, parts[1:]):
            self.assertLess(start,end)
            self.assertLessEqual(end,next_start)
        for start,end in regions:
            covered = sum(max(0,min(end,b)-max(start,a)) for a,b in parts)
            self.assertEqual(covered,end-start)

    def test_fallback_covers_whole_file(self):
        audio = np.ones(SAMPLE_RATE * 17, dtype=np.float32) * .1
        parts = split_regions(audio)
        self.assertEqual(parts[0][0], 0)
        self.assertEqual(parts[-1][1], len(audio))
        self.assertEqual(sum(b-a for a,b in parts), len(audio))
        self.assertEqual(split_regions(audio, []), [])

if __name__ == "__main__":
    unittest.main()
