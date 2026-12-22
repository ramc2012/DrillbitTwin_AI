// One audio context for the whole tab. Creating a new one per beep exhausts the browser's limit, after which an alarm
// that is still active goes silent.
let context = null;

export function playAlarmTone(critical) {
    try {
        context ??= new (window.AudioContext || window.webkitAudioContext)();
        if (context.state === 'suspended') context.resume();
        const beep = (at, frequency, duration) => {
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.type = 'square';
            oscillator.frequency.setValueAtTime(frequency, at);
            gain.gain.setValueAtTime(0.18, at);
            gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
            oscillator.start(at);
            oscillator.stop(at + duration);
        };
        const now = context.currentTime;
        if (critical) {
            beep(now, 1200, 0.12);
            beep(now + 0.18, 1200, 0.12);
        } else {
            beep(now, 800, 0.18);
        }
    } catch {
        // The browser blocks sound until the user has clicked somewhere on the page.
    }
}
