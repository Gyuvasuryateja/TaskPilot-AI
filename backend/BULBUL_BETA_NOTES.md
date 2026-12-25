# Bulbul v4 Pro beta observations

The recorded run in `bulbul-beta-report.json` used `bulbul:v4-pro`,
`aparna_en_companion`, pace 1.0 and WAV output. Eleven standard samples and
three happy-tag expressive samples completed. The report records inputs, latency,
audio size and Saaras transcripts.

One Tamil standard sample had a normalized round-trip character error rate of
0.02. The remaining recorded samples had 0.00. This is a combined Bulbul-to-Saaras
measurement, so it does not establish a Bulbul defect. A native listener should
compare the audio with the input before attributing the difference.

Suggested follow-up

1. Run `language_smoke.py` with `--audio-dir` to collect WAV files.
2. Listen for pronunciation, naturalness and happy-tag delivery in each language.
3. Repeat any suspected issue three times and record the exact input, settings,
   timestamp, expected result and audible result.
4. Submit only confirmed observations using the official Sarvam feedback form.

The automated run does not evaluate emotional realism or regional accents by ear.
