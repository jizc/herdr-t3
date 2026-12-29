// The assistant's own window: a second Herdr on the same terminals, as Herdr opens one window per home folder. That home lies
// beside the main one's, filled by scripts/update.sh, so the window keeps its own place on the screens, size and zoom.
import { appHome, exec, setShared, shared } from "herdr";

const MARK = "-assistant", KEY = "assistant.apart";

/** This copy runs in the assistant's own window, not in the main one. */
export const inOwnWindow = () => appHome().endsWith(MARK);
/** In the main window: the assistant lives in its own. */
export const isApart = () => !inOwnWindow() && shared(KEY) === true;
export const setApart = (on) => setShared(KEY, on);

// window.cmd, as Herdr picks the window by an environment variable, which exec() can't set.
const herdr = (...args) => exec("cmd", ["/d", "/c", `${appHome()}\\mods\\assistant\\window.cmd`, inOwnWindow() ? appHome().slice(0, -MARK.length) : appHome() + MARK, ...args]);

/** Opens the other window, or brings it forward. Never awaited: Herdr's exec() ends only when a window it opened closes. */
export const showOther = () => { herdr().catch(() => {}); };
/** Whether the other window is open. */
export const otherIsOpen = async () => (await herdr("status")).code === 0;
/** Runs one of this mod's commands in the other window; false when that isn't open. */
export const tellOther = async (command) => (await herdr("do", command)).code === 0;
