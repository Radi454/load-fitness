/* What the focus mode does when a rest ends.
 *
 * The three switches live in Settings and the screen only reads them; the rule
 * that turns them into a sound, a buzz and a notification lives here, so it is
 * one rule with a test rather than three `if`s inside a component. The effects
 * are passed in: a test can see exactly which one was called, and the screen
 * passes the app's own beep, buzz and notification.
 */
export type AlertPrefs = { sound: boolean; vibrate: boolean; restAlert?: boolean };

export type AlertSink = {
    beep: () => void;
    buzz: () => void;
    notify: () => void;
};

/** One alert per rest that ends: the sound and the buzz the person turned on,
 *  and the notification where the device supports it and they asked for it. */
export function restEnded(prefs: AlertPrefs, sink: AlertSink): void {
    if (prefs.sound) sink.beep();
    if (prefs.vibrate) sink.buzz();
    if (prefs.restAlert) sink.notify();
}
