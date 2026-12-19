import { SKIN_IDS } from '@gk/themes';
import { STORAGE_KEYS } from '@gk/user-prefs';

/** The mark a browser tab gets once the start screen showed in it (D-097): a reload or a language change keeps it. */
export const OPENED_TAB_KEY = 'gk.opened.v1';

export interface BootScriptOptions {
  /** Shown when the app code could not start at all (very old browser, blocked scripts). */
  unsupportedMessage: string;
  /** API origin for the failure report; empty = same origin. */
  apiBase?: string;
}

/**
 * Tiny inline script that runs before the first paint. It is written in old-style JavaScript on
 * purpose: it has to work even in browsers that cannot run the app itself.
 *  - applies the saved skin (no flash of the default skin);
 *  - marks TV / car pages so their larger type scale applies immediately;
 *  - marks a fresh launch of the start screen, which shows the intro (D-099);
 *  - keeps the first few errors that happen before the app code is running, so they are not lost;
 *  - if the app has not started after 15 seconds and errors were seen, tells the user and
 *    reports it to the operator (so unsupported browsers show up in the error log).
 * It only reads this browser's own storage and the page path.
 */
export function buildBootScript(options: BootScriptOptions): string {
  const skinKey = JSON.stringify(STORAGE_KEYS.skinMirror);
  const openedKey = JSON.stringify(OPENED_TAB_KEY);
  const skins = JSON.stringify(SKIN_IDS);
  const message = JSON.stringify(options.unsupportedMessage);
  const endpoint = JSON.stringify(`${(options.apiBase ?? '').replace(/\/+$/, '')}/api/errors`);
  return (
    `(function(){var w=window,d=document.documentElement;` +
    `try{var s=localStorage.getItem(${skinKey});if(s&&${skins}.indexOf(s)>=0)d.setAttribute('data-skin',s);}catch(e){}` +
    `try{var m=location.pathname.match(/^\\/[^\\/]+\\/(tv|car)(\\/|$)/);if(m)d.setAttribute('data-device',m[1]);}catch(e){}` +
    // The intro (D-099): only a fresh tab on the start screen (/<locale>/), never a reload or a language
    // change (the tab keeps its mark), a room, the TV or the car screens; never in automated browsers.
    `try{if(/^\\/[^\\/]+\\/?$/.test(location.pathname)&&!navigator.webdriver&&!sessionStorage.getItem(${openedKey}))d.setAttribute('data-intro','1');}catch(e){}` +
    `w.__gkEarly=[];` +
    `w.addEventListener('error',function(e){var q=w.__gkEarly;if(q&&q.length<5)q.push(String((e&&e.message)||'error').slice(0,300));},true);` +
    `setTimeout(function(){var q=w.__gkEarly;if(!q||!q.length)return;w.__gkEarly=null;` +
    `try{var b=document.createElement('p');b.setAttribute('role','alert');b.setAttribute('data-testid','boot-failed');` +
    `b.style.cssText='position:fixed;left:0;right:0;bottom:0;z-index:9999;margin:0;padding:16px;background:#7a1c1c;color:#fff;font:16px sans-serif;text-align:center';` +
    `b.appendChild(document.createTextNode(${message}));document.body.appendChild(b);}catch(e){}` +
    `try{var x=new XMLHttpRequest();x.open('POST',${endpoint},true);x.setRequestHeader('content-type','application/json');` +
    `x.send(JSON.stringify({level:'error',module:'CORE',code:'BOOT_FAILED',message:q[0],context:{path:location.pathname.slice(0,200),userAgent:String(navigator.userAgent).slice(0,300),extra:{errors:q.length}}}));}catch(e){}` +
    `},15000);})();`
  );
}
