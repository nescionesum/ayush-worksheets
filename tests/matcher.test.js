import test from "node:test";
import assert from "node:assert/strict";
import { prepareStory, follow, Reading } from "../app/js/matcher.js";
import { story } from "../dev/fixtures/read-aloud-story.js";

const line = "On Thursday the robot Optimus carried 2 heavy boxes past Joshua Kutryk of Canada at 9:30 and weighed 1,250 pounds.";
const words = prepareStory([line]);
const at = (t) => words.findIndex((w) => w.text.startsWith(t));
const go = (text, from = 0, opt) => follow(words, from, text, opt);

test("reads straight through", () => {
  const r = go(line);
  assert.equal(r.missed, null);
  assert.equal(r.cursor, words.length);
});
test("stops at a skipped word even if the rest is right", () => {
  const r = go("On Thursday the robot Optimus carried 2 boxes past Joshua Kutryk");
  assert.equal(r.missed, at("heavy"));
  assert.equal(r.cursor, at("heavy"));
});
test("stops at a wrong word and says what was heard", () => {
  const r = go("On Thursday the rabbit Optimus carried 2");
  assert.equal(r.missed, at("robot"));
  assert.equal(r.heardAs, "rabbit");
});
test("a wrong word at the very end of a block counts", () => {
  assert.equal(go("On Thursday the rowboat").missed, at("robot"));
});
test("pausing mid sentence is not a miss", () => {
  const r = go("On Thursday the robot");
  assert.equal(r.missed, null);
  assert.equal(r.cursor, at("robot") + 1);
});
test("names are loose but cannot be skipped", () => {
  assert.equal(go("optimist carried two", at("Optimus")).missed, null);
  assert.equal(go("Joshua coo trick of Canada", at("Joshua")).missed, null);
  assert.equal(go("Joshua of Canada", at("Joshua")).missed, at("Kutryk"));
});
test("numbers in any form", () => {
  for (const s of ["1250 pounds", "one thousand two hundred and fifty pounds", "twelve fifty pounds", "1,250 pounds"])
    assert.equal(go(s, at("1,250")).cursor, words.length, s);
  assert.equal(go("nine thirty and weighed", at("9:30")).missed, null);
  assert.equal(go("to heavy boxes", at("2")).missed, null);
  assert.equal(go("weighed pounds", at("weighed")).missed, at("1,250"));
});
test("a dropped article does not stop him", () => {
  assert.equal(go("On Thursday robot Optimus").cursor, at("carried"));
  assert.equal(go("On Thursday this robot Optimus").cursor, at("carried"));
});
test("stutters, fillers and repeats are fine", () => {
  assert.equal(go("On on Thursday um the ro robot the robot Optimus").cursor, at("carried"));
});
test("going back to the start of the sentence works", () => {
  const r = go("On Thursday the robot Optimus carried two heavy boxes", at("heavy"));
  assert.equal(r.missed, null);
  assert.equal(r.cursor, at("boxes") + 1);
});
test("fixing a miss inside the same block works", () => {
  const r = go("On Thursday the robot Optimus carried two boxes past heavy boxes past Joshua");
  assert.equal(r.missed, null);
  assert.equal(r.cursor, at("Joshua") + 1);
});
test("talking about something else is ignored", () => {
  const r = go("dad can we get pizza tonight please", at("heavy"));
  assert.equal(r.tried, false);
  assert.equal(r.cursor, at("heavy"));
});
test("unfinished last word is not judged", () => {
  const r = go("On Thursday the rob", 0, { partial: true });
  assert.equal(r.missed, null);
  assert.equal(r.cursor, at("robot"));
});
test("source marks and lone dashes are not words", () => {
  const w = prepareStory(["It works [1][2]. Ice \u2014 lots of it \u2014 melts."]);
  assert.deepEqual(w.map((x) => x.norm), ["it", "works", "ice", "lots", "of", "it", "melts"]);
});
test("hyphenated and joined words", () => {
  const w = prepareStory(["A tumor-on-a-chip fly trap spacecraft."]);
  assert.equal(follow(w, 0, "A tumor on a chip flytrap space craft").cursor, w.length);
});
test("Skip shows after 3 tries and moves one word on", () => {
  const r = new Reading(["The robot carried heavy boxes."]);
  r.hearBlock("the robot carried boxes");
  assert.equal(r.canSkip, false); assert.equal(r.skip(), false);
  r.hearBlock("heaven");
  assert.equal(r.canSkip, false);
  r.hearBlock("havoc");
  assert.equal(r.canSkip, true);
  assert.equal(r.skip(), true);
  assert.equal(r.words[r.cursor].norm, "boxes");
  r.hearBlock("boxes");
  assert.equal(r.done, true);
  assert.deepEqual([...r.skipped], [3]);
});
test("getting it right clears the tries", () => {
  const r = new Reading(["The robot carried heavy boxes home."]);
  r.hearBlock("the robot carried boxes"); r.hearBlock("heavy");
  assert.equal(r.stuck, null); assert.equal(r.tries, 0);
});
test("the preview never judges", () => {
  const r = new Reading(story.paragraphs);
  r.hearPartial("In 2021 a small helicopter Ingenuity did some");
  assert.equal(r.stuck, null); assert.equal(r.cursor, 0);
  assert.equal(r.words[r.preview].norm, "named");
});
test("the test story reads cleanly against itself, in chunks", () => {
  const r = new Reading(story.paragraphs);
  for (const p of story.paragraphs) for (const s of p.split(/(?<=[.!])\s/)) r.hearBlock(s);
  assert.equal(r.done, true); assert.equal(r.missed.size, 0);
});
test("a wrong try near an earlier name still counts as a try", () => {
  const r = go("haven", at("heavy"));
  assert.equal(r.missed, at("heavy"));
  assert.equal(r.heardAs, "haven");
});
test("reading past a missed word points back to it before the block ends", () => {
  const r = new Reading(["The robot carried heavy boxes home today."]);
  r.hearPartial("the robot carried boxes home to");
  assert.equal(r.goBack, 3); assert.equal(r.tries, 0);
  r.hearPartial("the robot carried boxes home heavy boxes home to");
  assert.equal(r.goBack, null); assert.equal(r.preview, 6);
});
test("after a miss he starts again a few words back, in the same paragraph", () => {
  const r = new Reading(["One two.", "The robot carried heavy boxes."]);
  r.hearBlock("one two the robot carried boxes");
  assert.deepEqual(r.restart, { from: 2, to: 5 });
  r.hearBlock("the robot carried heavy boxes");
  assert.equal(r.restart, null); assert.equal(r.done, true);
});
test("starting a name is not reading it, or the word after it", () => {
  const r = new Reading(["They landed in a place called Jezero Crater today."]);
  r.hearPartial("They landed in a place called je je je");
  assert.equal(r.words[r.preview].text, "Jezero");
  r.hearBlock("They landed in a place called Zjen.");
  assert.equal(r.words[r.stuck].text, "Jezero");
  r.hearBlock("a place called Jezaro");
  assert.equal(r.words[r.cursor].text, "Crater");
  r.hearBlock("Curtain");
  assert.equal(r.words[r.stuck].text, "Crater");
});
test("source marks are kept aside for showing", () => {
  const w = prepareStory(["It is called Gen 3 [1]. Two came [2][3], then more."]);
  assert.deepEqual(w.filter((x) => x.mark).map((x) => [x.text, x.mark]), [["3.", "[1]"], ["came,", "[2][3]"]]);
});
