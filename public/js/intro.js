const intro = document.getElementById("intro");
const introContent = document.getElementById("intro-content");
const desktop = document.getElementById("desktop");
const homeForm = document.getElementById("home-omnibox");
const homeAddress = document.getElementById("home-address");
const wallpaper = document.getElementById("desktop-wallpaper");
const privacyPolicyButton = document.getElementById("privacy-policy-open");
const privacyPolicyTemplate = document.getElementById("privacy-policy-template");
const privacyPolicyReadKey = "onix:privacy-policy-read";

function getPrivacyPolicyVersion() {
	const policy = privacyPolicyTemplate?.content.querySelector(".privacy-policy");
	return policy?.textContent.replace(/\s+/g, " ").trim() ?? "";
}

function updatePrivacyPolicyReadState() {
	const policyVersion = getPrivacyPolicyVersion();
	let readVersion = "";
	try {
		readVersion = localStorage.getItem(privacyPolicyReadKey) ?? "";
	} catch {
		// Keep the link usable when browser storage is unavailable.
	}
	privacyPolicyButton.classList.toggle("privacy-policy-button--read", Boolean(policyVersion && readVersion === policyVersion));
	return policyVersion;
}

const privacyPolicyVersion = updatePrivacyPolicyReadState();

let launching = false;
let launchGeneration = 0;

function delay(ms) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

function nextFrame() {
	return new Promise(resolve => requestAnimationFrame(resolve));
}

function waitForAnimation(element, animationName, fallbackMs = 1600) {
	const animationNames = new Set(Array.isArray(animationName) ? animationName : [animationName]);
	return new Promise(resolve => {
		let settled = false;
		const finish = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			element.removeEventListener("animationend", onEnd);
			element.removeEventListener("animationcancel", onEnd);
			resolve();
		};
		const onEnd = event => {
			if (event.target === element && animationNames.has(event.animationName)) finish();
		};
		const timer = setTimeout(finish, fallbackMs);
		element.addEventListener("animationend", onEnd);
		element.addEventListener("animationcancel", onEnd);
	});
}

function waitForPageLoad() {
	if (document.readyState === "complete") return Promise.resolve();
	return new Promise(resolve => {
		window.addEventListener("load", resolve, { once: true });
	});
}

function waitForThemeReady() {
	if (document.documentElement.dataset.themeReady === "true") return Promise.resolve();
	return new Promise(resolve => {
		document.documentElement.addEventListener("onix:theme-ready", resolve, { once: true });
	});
}

async function startIntro() {
	await Promise.all([
		waitForPageLoad(),
		waitForThemeReady(),
		document.fonts?.ready ?? Promise.resolve(),
	]);

	await nextFrame();
	await nextFrame();

	// The wallpaper zooms behind the iris. The black iris overlay
	// belongs to #intro and reveals the wallpaper as it expands.
	const irisOpening = waitForAnimation(intro, "intro-iris-open", 1400);
	const wallpaperZoom = waitForAnimation(wallpaper, "wallpaper-zoom-in", 1400);

	intro.classList.add("intro--opening");
	wallpaper.classList.add("desktop-wallpaper--opening");

	// Brand and search field enter 300ms after the iris starts.
	await delay(300);
	introContent.classList.add("is-visible");

	await Promise.all([irisOpening, wallpaperZoom]);
	intro.classList.remove("intro--opening");
	intro.classList.add("intro--opened");
	if (!launching) homeAddress.focus({ preventScroll: true });
}

async function launchDesktop(detail) {
	if (launching || (!detail.settings && !detail.privacy && !detail.input?.trim())) return;
	launching = true;
	const currentLaunch = ++launchGeneration;

	// Start the first window as the start-page contents begin fading out.
	introContent.classList.remove("is-visible");
	introContent.classList.add("is-leaving");
	desktop.hidden = false;
	document.body.classList.remove("intro-mode");
	document.body.classList.add("browser-mode");
	window.dispatchEvent(new CustomEvent("onix:launch", { detail }));

	await waitForAnimation(introContent, ["intro-content-hide", "reduce-intro-content-hide"], 700);
	if (!launching || currentLaunch !== launchGeneration) return;

	intro.hidden = true;
	introContent.classList.remove("is-leaving");
}

homeForm.addEventListener("submit", event => {
	event.preventDefault();
	void launchDesktop({ input: homeAddress.value.trim() });
});

window.addEventListener("onix:open-settings", () => {
	void launchDesktop({ settings: true });
});

privacyPolicyButton.addEventListener("click", () => {
	privacyPolicyButton.classList.add("privacy-policy-button--read");
	try {
		if (privacyPolicyVersion) localStorage.setItem(privacyPolicyReadKey, privacyPolicyVersion);
	} catch {
		// The visual state still updates for this session if storage is unavailable.
	}
	window.dispatchEvent(new Event("onix:open-privacy"));
});

window.addEventListener("onix:open-privacy", () => {
	void launchDesktop({ privacy: true });
});

window.addEventListener("onix:return-home", () => {
	launching = false;
	launchGeneration++;

	intro.hidden = false;
	intro.classList.remove("intro--opening");
	intro.classList.add("intro--opened");
	introContent.classList.remove("is-visible", "is-leaving");
	document.body.classList.remove("browser-mode");
	document.body.classList.add("intro-mode");

	// Restart the start-page reveal as the final window begins closing.
	void introContent.offsetWidth;
	introContent.classList.add("is-visible");
	homeAddress.value = "";
	homeAddress.focus({ preventScroll: true });
});

startIntro();
