/**
 * Example resolutions, offered as chips under the text box in the "Hang your
 * resolution" panel. Typing your own words is the main way; a chip only fills
 * the box, and the player can still edit it before hanging.
 *
 * Every one is within MAX_TEXT and passes the server's word list; see
 * tests/unit/resolutionBoard.test.ts.
 */

export const RESOLUTION_EXAMPLES: readonly string[] = [
  'Learn to swim',
  'Call my parents every week',
  'Read 12 books this year',
  'Walk 10,000 steps a day',
  'Save a little every month',
  'Visit Munnar with friends',
  'Learn a new song on guitar',
  'Be kinder to myself',
  // "I will cook for my family on Sundays" / "Sleep well, laugh a lot"
  'ഞായറാഴ്ച വീട്ടുകാർക്ക് പാചകം ചെയ്യും',
  'നന്നായി ഉറങ്ങും, നന്നായി ചിരിക്കും',
]
