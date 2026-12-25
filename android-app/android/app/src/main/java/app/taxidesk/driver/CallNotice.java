package app.taxidesk.driver;

import java.util.Locale;

/** The words on WhatsApp's incoming call notice and call screen. Plain Java, so it can be tested without a phone. */
final class CallNotice {
    private CallNotice() {}

    private static String norm(CharSequence s) {
        return s == null ? "" : s.toString().toLowerCase(Locale.UK).replaceAll("[^\\p{L} ]+", " ").replaceAll("\\s+", " ").trim();
    }

    /** A button that answers the call. Whole labels only, so a chat message with "answer" in it never counts. */
    static boolean isAnswer(CharSequence label) {
        switch (norm(label)) {
            case "answer": case "accept": case "answer call": case "accept call": case "swipe up to accept": case "swipe up to answer":
                return true;
            default:
                return false;
        }
    }

    static boolean isDecline(CharSequence label) {
        switch (norm(label)) {
            case "decline": case "reject": case "ignore": case "decline call": case "reject call": case "swipe up to decline":
                return true;
            default:
                return false;
        }
    }

    /** Video and group calls are left for the driver. */
    static boolean leaveAlone(CharSequence title, CharSequence text) {
        String s = " " + norm(text) + " " + norm(title) + " ";
        return s.contains(" video call ") || s.contains(" group call ") || s.contains(" group voice call ");
    }

    /** May we answer? Only when switched on, and the driver app said "free" within the last 3 minutes. Else why not. */
    static String blockedBy(boolean on, boolean free, long saidAt, long now) {
        if (!on) return "auto-answer is off";
        if (saidAt <= 0 || now < saidAt || now - saidAt > 180_000) return "TaxiDesk wasn't open";
        if (!free) return "you were busy, off or with a passenger";
        return null;
    }
}
