import test from "node:test";
import assert from "node:assert/strict";
import { prepareStory, Reading } from "../app/js/matcher.js";
import { story } from "../dev/fixtures/read-aloud-story.js";

const line = "On Thursday the robot Optimus carried 2 heavy boxes past Joshua Kutryk of Canada at 9:30 and weighed 1,250 pounds.";
const words = prepareStory([line]);
const at = (t) => words.findIndex((w) => w.text.startsWith(t));
// A reading that has already got to word `from`.
const start = (from = 0, paras = [line]) => { const r = new Reading(paras); for (let i = 0; i < from; i++) r.got.add(i); r.cursor = from; return r; };
const go = (text, from = 0) => { const r = start(from); r.last = r.hearBlock(text); return r; };
const pinks = (r) => [...r.pink].sort((a, b) => a - b).map((i) => r.words[i].norm);
const next = (r) => r.words[r.cursor]?.norm;

test("reads straight through", () => {
  const r = go(line);
  assert.equal(r.done, true); assert.deepEqual(pinks(r), []);
});
test("a skipped word turns pink and he is not stopped", () => {
  const r = go("On Thursday the robot Optimus carried 2 boxes past Joshua Kutryk");
  assert.deepEqual(pinks(r), ["heavy"]); assert.equal(next(r), "of");
});
test("several misses in one long block", () => {
  const r = go("On Thursday the rabbit Optimus carried two heavy foxes past Joshua Kutryk of Canada at nine thirty and weighed 1250 pounds");
  assert.deepEqual(pinks(r), ["robot", "boxes"]); assert.equal(r.done, true);
  assert.deepEqual(r.summary().missed, [{ word: "robot", heard: ["rabbit"] }, { word: "boxes", heard: ["foxes"] }]);
});
test("going back and reading a pink word right makes it yellow", () => {
  const r = go("On Thursday the robot Optimus carried two boxes past Joshua");
  assert.deepEqual(r.hearBlock("two heavy boxes").fixed, [at("heavy")]);
  assert.deepEqual(pinks(r), []); assert.equal(next(r), "kutryk");
  assert.equal(r.summary().fixed[0].word, "heavy");
});
test("a wrong word right before a pause: he is still at it", () => {
  const r = go("On Thursday the rowboat");
  assert.equal(r.look(at("robot")), ""); assert.equal(next(r), "robot");
  r.hearBlock("robot Optimus carried");
  assert.equal(r.look(at("robot")), "read"); assert.equal(next(r), "2");
  const q = go("On Thursday the rowboat");
  q.hearBlock("Optimus carried two heavy");
  assert.deepEqual(pinks(q), ["robot"]); assert.equal(next(q), "boxes");
  assert.deepEqual(q.summary().missed, [{ word: "robot", heard: ["rowboat"] }]);
});
test("noise, talk and fillers mark nothing", () => {
  for (const s of ["yeah", "good job", "uh", "dad can we get pizza tonight please"]) {
    const r = go(s, at("heavy"));
    assert.equal(next(r), "heavy", s); assert.equal(r.look(at("heavy")), "", s); assert.equal(r.slips.size, 0, s);
  }
});
test("one stray match further on does not drag him along", () => {
  const r = go("of", at("heavy"));
  assert.equal(next(r), "heavy"); assert.deepEqual(pinks(r), []);
  r.hearBlock("heavy boxes past Joshua Kutryk of Canada");
  assert.deepEqual(pinks(r), []); assert.equal(next(r), "at");
});
test("skipping a whole stretch marks all of it, once he has read on", () => {
  const r = go("On Thursday the robot of Canada at nine thirty and weighed 1250 pounds");
  assert.deepEqual(pinks(r), ["optimus", "carried", "2", "heavy", "boxes", "past", "joshua", "kutryk"]);
});
test("pausing mid sentence is not a miss", () => {
  const r = go("On Thursday the robot");
  assert.equal(r.slips.size, 0); assert.equal(next(r), "optimus");
});
test("names are loose but cannot be skipped", () => {
  assert.equal(next(go("optimist carried two", at("Optimus"))), "heavy");
  assert.deepEqual(pinks(go("Joshua coo trick of Canada", at("Joshua"))), []);
  assert.deepEqual(pinks(go("Joshua of Canada", at("Joshua"))), ["kutryk"]);
});
test("numbers in any form", () => {
  for (const s of ["1250 pounds", "one thousand two hundred and fifty pounds", "twelve fifty pounds", "1,250 pounds"]) {
    const r = go(s, at("1,250")); assert.equal(r.done, true, s); assert.equal(r.slips.size, 0, s);
  }
  assert.deepEqual(pinks(go("nine thirty and weighed", at("9:30"))), []);
  assert.deepEqual(pinks(go("to heavy boxes", at("2"))), []);
  assert.deepEqual(pinks(go("weighed pounds", at("weighed"))), ["1250"]);
});
test("a dropped article is not a miss", () => {
  for (const s of ["On Thursday robot Optimus", "On Thursday this robot Optimus"]) {
    const r = go(s); assert.equal(next(r), "carried"); assert.deepEqual(pinks(r), []); assert.equal(r.look(2), "read");
  }
});
test("stutters, fillers and repeats are fine", () => {
  const r = go("On on Thursday um the ro robot the robot Optimus");
  assert.equal(next(r), "carried"); assert.deepEqual(pinks(r), []);
});
test("going back to the start of the sentence works", () => {
  const r = go("On Thursday the robot Optimus carried two heavy boxes", at("heavy"));
  assert.equal(next(r), "past"); assert.equal(r.slips.size, 0);
});
test("fixing a miss inside the same block works", () => {
  const r = go("On Thursday the robot Optimus carried two boxes past heavy boxes past Joshua");
  assert.deepEqual(pinks(r), []); assert.equal(next(r), "kutryk");
});
test("source marks and lone dashes are not words", () => {
  const w = prepareStory(["It works [1][2]. Ice \u2014 lots of it \u2014 melts."]);
  assert.deepEqual(w.map((x) => x.norm), ["it", "works", "ice", "lots", "of", "it", "melts"]);
});
test("hyphenated and joined words", () => {
  const r = start(0, ["A tumor-on-a-chip fly trap spacecraft."]);
  r.hearBlock("A tumor on a chip flytrap space craft");
  assert.equal(r.done, true); assert.equal(r.slips.size, 0);
});
test("the last word can be missed and the story still finishes", () => {
  const r = start(0, ["The robot carried boxes."]);
  r.hearBlock("the robot carried foxes");
  assert.equal(r.done, true); assert.deepEqual(pinks(r), ["boxes"]);
});
test("the summary counts words, time and misses", () => {
  const r = start(0, ["The robot carried heavy boxes home today."]);
  r.hearBlock("the robot carried heaven", 3000);
  r.hearBlock("dad can we get pizza tonight please", 9000);
  r.hearBlock("carried heavy foxes home today", 4000);
  assert.deepEqual(r.summary(), {
    finished: true, wordsTotal: 7, wordsRead: 6, seconds: 7,
    missed: [{ word: "boxes", heard: ["foxes"] }], fixed: [{ word: "heavy", heard: ["heaven"] }],
  });
});
test("short forms match long ones, both ways", () => {
  const p = ["It is shaped like a person. That is big. They don't stop."];
  const r = start(0, p); r.hearBlock("It's shaped like a person. That's big. They do not stop.");
  assert.equal(r.done, true); assert.equal(r.slips.size, 0);
  const q = start(0, p); q.hearBlock("It shaped like a person"); assert.deepEqual(pinks(q), ["is"]);
});
test("a dropped s is a miss", () => {
  const r = start(0, ["A pair of robots carries a couch together."]);
  r.hearBlock("a pair of robots carry a couch together");
  assert.deepEqual(pinks(r), ["carries"]);
});
test("the preview only moves the highlight", () => {
  const r = new Reading(story.paragraphs);
  r.hearPartial("In 2021 a small helicopter Ingenuity did some");
  assert.equal(r.cursor, 0); assert.equal(r.pink.size, 0);
  assert.equal(r.look(1), "read");
  const q = start(); q.hearPartial("On Thursday the rabbit Optimus carried two hea");
  assert.equal(q.words[q.preview.cursor].norm, "heavy");
  assert.equal(q.look(at("robot")), "passed"); assert.equal(q.look(at("carried")), "read");
  q.hearBlock("On Thursday the robot");
  assert.equal(q.look(at("carried")), "");
});
test("the test story reads cleanly against itself, in chunks", () => {
  const r = new Reading(story.paragraphs);
  for (const p of story.paragraphs) for (const s of p.split(/(?<=[.!])\s/)) r.hearBlock(s);
  assert.equal(r.done, true); assert.equal(r.slips.size, 0);
});
test("starting a name is not reading it, or the word after it", () => {
  const r = start(0, ["They landed in a place called Jezero Crater today and slept."]);
  r.hearPartial("They landed in a place called je je je");
  assert.equal(r.words[r.preview.cursor].text, "Jezero");
  r.hearBlock("They landed in a place called Zjen.");
  assert.equal(r.words[r.cursor].text, "Jezero");
  r.hearBlock("a place called Jezaro");
  assert.equal(r.words[r.cursor].text, "Crater");
});
test("source marks are kept aside for showing", () => {
  const w = prepareStory(["It is called Gen 3 [1]. Two came [2][3], then more."]);
  assert.deepEqual(w.filter((x) => x.mark).map((x) => [x.text, x.mark]), [["3.", "[1]"], ["came,", "[2][3]"]]);
});
test("a name heard in pieces is found even with an earlier \"a\" in the story", () => {
  const r = start(0, ["They put in a spare. On Tuesday, astronauts Anil Menon of NASA finished the job."]);
  r.hearBlock("They put in a spare. On Tuesday astronauts"); r.hearBlock("Eno.");
  assert.deepEqual(pinks(r), ["anil"]);
  r.hearBlock("A Neil?");
  assert.deepEqual(pinks(r), []); assert.equal(next(r), "of");
});
test("misses stay pale until the paragraph is finished, and can be fixed then", () => {
  const long = "Robots play soccer on a field while many people stand near the gate and watch them kick one red ball back and forth for more than an hour every single day.";
  const r = start(0, [long, "Then the crowd went home."]);
  r.hearBlock(long.replace("soccer", "sucker").replace("every single day", "every"));
  assert.equal(r.look(2), "passed"); assert.deepEqual(r.toFix, []);
  r.hearBlock("every single day");
  assert.equal(r.look(2), "pink"); assert.deepEqual(r.toFix, [2]);
  r.hearBlock("Robots play soccer on a field"); // more than 25 words back
  assert.equal(r.look(2), "read"); assert.deepEqual(r.toFix, []); assert.equal(next(r), "then");
  r.hearBlock("Then the crowd went home"); assert.equal(r.done, true);
});
test("rare words are loose, others are not", () => {
  const p = ["A protein called thaumatin that tastes sweet has receptors near it."];
  const r = new Reading(p, ["thaumatin"]);
  r.hearBlock("A protein called"); r.hearBlock("Dummatin"); r.hearBlock("that tastes sweet has receptacles near it");
  assert.deepEqual(pinks(r), ["receptors"]);
  const q = new Reading(p, ["thaumatin"]); q.hearBlock("a protein called comedy that tastes sweet");
  assert.deepEqual(pinks(q), ["thaumatin"]);
});
test("British and American spelling are the same word", () => {
  for (const [uk, us] of ["tumour tumor", "tumours tumors", "fibre fiber", "centre center", "behaviour behavior", "favourite favorite", "organise organize", "analysed analyzed", "travelling traveling", "aluminium aluminum", "leukaemia leukemia", "haemoglobin hemoglobin"].map((p) => p.split(" "))) {
    const r = start(0, [`A ${us} is here now.`]); r.hearBlock(`a ${uk} is here now`);
    assert.equal(r.slips.size, 0, uk); assert.equal(r.done, true, uk);
  }
  const r = start(0, ["The tumors grow fast here."]); r.hearBlock("the tumour grow fast here");
  assert.deepEqual(pinks(r), ["tumors"]);
});
