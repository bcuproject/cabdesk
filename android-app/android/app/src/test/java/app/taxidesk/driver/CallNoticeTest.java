package app.taxidesk.driver;

import static org.junit.Assert.*;

import org.junit.Test;

public class CallNoticeTest {

    @Test
    public void answerButtons() {
        for (String s : new String[] { "Answer", "ACCEPT", "Swipe up to accept", "Answer call" }) assertTrue(s, CallNotice.isAnswer(s));
        for (String s : new String[] { "Decline", "Can you answer me?", "Accepted", "", null }) assertFalse("" + s, CallNotice.isAnswer(s));
        assertTrue(CallNotice.isDecline("Decline"));
        assertFalse(CallNotice.isDecline("Answer"));
    }

    @Test
    public void videoAndGroupCallsAreLeft() {
        assertFalse(CallNotice.leaveAlone("Sam", "Incoming voice call"));
        assertTrue(CallNotice.leaveAlone("Sam", "Incoming video call"));
        assertTrue(CallNotice.leaveAlone("Family", "Incoming group call"));
    }

    @Test
    public void onlyWhenTheDriverCanTalk() {
        long now = 10_000_000;
        assertNull(CallNotice.blockedBy(true, true, now - 1000, now));
        assertNotNull(CallNotice.blockedBy(false, true, now - 1000, now));
        assertNotNull("passenger on board", CallNotice.blockedBy(true, false, now - 1000, now));
        assertNotNull("page gone quiet", CallNotice.blockedBy(true, true, now - 181_000, now));
        assertNotNull("never told", CallNotice.blockedBy(true, true, 0, now));
    }
}
