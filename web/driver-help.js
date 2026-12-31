// What a passenger needs from the taxi (General Dispatcher's 244), in words for the driver. It may be about someone's health, so it's shown only
// with a job that's offered or theirs, and never saved or logged here. A code this page doesn't know is still said to be there.
const HELP = { ramp: "Wheelchair ramp needed", hand: "Needs help getting in and out", dog: "Has an assistance dog" };
/** The codes in words. An offer has the words already (driver-offers.js), and they come back as they are. */
export const helpWords = (list) => typeof list === "string" ? list : [...new Set((Array.isArray(list) ? list : []).map((k) => HELP[k] ?? "Needs some help"))].join(". ");
