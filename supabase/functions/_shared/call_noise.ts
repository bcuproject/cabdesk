// What the caller said, without the sounds the transcriber writes down as if they were words. Anything that isn't a
// real word is ignored: sound tags ("(coughs)", "*sniff*", "[music]"), sound words ("Sniff.", "breathing",
// "background noise") and, when nothing else was said, fillers ("um", "uh", "hmm"). Returns "" when nothing real is
// left, so the AI says nothing and keeps listening instead of answering a noise.
const TAGS = /\([^)]{0,40}\)|\*[^*]{0,40}\*|\[[^\]]{0,40}\]|<\|[^|>]{0,40}\|>|[♪♫]+/g;
const SOUND_WORDS = [
  "sniff(s|ing|les?|ling)?", "cough(s|ing)?", "sneez(e|es|ing)", "clears? (his|her|their|my) throat", "throat clear(ing)?",
  "breath(s|ing)?", "breathes?", "heavy breathing", "sighs?", "sighing", "gasps?", "yawn(s|ing)?", "groans?", "hiccups?",
  "laugh(s|ing|ter)?", "giggl(e|es|ing)", "chuckl(e|es|ing)", "sobs?", "crying", "grunts?", "coughing fit",
  "(background )?(noise|music|chatter|voices|talking)", "static", "silence", "click(s|ing)?", "beep(s|ing)?", "buzz(ing)?",
  "(dog )?bark(s|ing)", "door (slams?|closes?|opens?)", "footsteps", "wind", "traffic( noise)?", "engine( noise)?",
  "applause", "clapping", "inaudible", "unintelligible", "indistinct", "crosstalk", "mumbl(e|es|ing)", "muffled( speech)?",
].join("|");
// only on its own, as a whole fragment ("..., sniff." / "Breathing."), so a street like "Clicks Lane" is kept
const SOUNDS = new RegExp(`(^|[,.!?;:]\\s*)(${SOUND_WORDS})(?=\\s*[,.!?;:]|\\s*$)[.!]?`, "gi");
const FILLERS = /^(u+h+|u+m+|e+r+m*|e+h+|a+h+|o+h+|h+m+|m+h*m*|mm+hm+|uh+huh|huh|ooh+|aah+|tsk|pfft?|shh+|psst|hm+)$/;

export function cleanHeard(text: string): string {
  const t = String(text ?? "").replace(TAGS, " ").replace(SOUNDS, "$1").replace(/\s+/g, " ").replace(/^[\s,.!?;:-]+/, "").trim();
  const words = t.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  return words.length && !words.every((w) => FILLERS.test(w)) ? t : "";
}
