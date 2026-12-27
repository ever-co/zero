import React from 'react';
import { useColorMode } from '@docusaurus/theme-common';

/**
 * Header right-side controls — matched 1:1 to the family site's SiteHeader:
 * GitHub · Discord · language switch · theme toggle · "Get Started" button.
 * Icons use the shared `.ever-nav-icon` circle; the button uses `.ever-getstarted`
 * (outline + shine); the language switch is a decorative flag dropdown
 * (English real, others "Soon") — all defined in src/css/custom.css.
 */

const GITHUB = 'https://github.com/ever-co/zero';
const DISCORD = 'https://discord.gg/hKQfn4j';

const GitHubIcon = () => (
	<svg viewBox="0 0 24 24" fill="#8b8b95" aria-hidden="true">
		<path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z" />
	</svg>
);

const DiscordIcon = () => (
	<svg viewBox="0 0 24 24" fill="#7289da" aria-hidden="true">
		<path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
	</svg>
);

const UsFlag = () => (
	<svg className="ever-flag" viewBox="0 0 20 14" width="20" height="14" aria-hidden="true">
		<rect width="20" height="14" rx="2" fill="#b22234" />
		<g fill="#fff">
			<rect y="2" width="20" height="1.08" />
			<rect y="4.15" width="20" height="1.08" />
			<rect y="6.3" width="20" height="1.08" />
			<rect y="8.46" width="20" height="1.08" />
			<rect y="10.6" width="20" height="1.08" />
		</g>
		<rect width="9" height="7.54" rx="1" fill="#3c3b6e" />
	</svg>
);

const Chevron = () => (
	<svg className="ever-chev" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
		<path d="M2.5 4.5L6 8l3.5-3.5" />
	</svg>
);

const SunIcon = () => (
	<svg width={18} height={18} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
		<path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
	</svg>
);

const MoonIcon = () => (
	<svg width={18} height={18} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
		<path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" />
	</svg>
);

const RightMenu: React.FC = () => {
	const { colorMode, setColorMode } = useColorMode();
	const toggleColorMode = () => setColorMode(colorMode === 'dark' ? 'light' : 'dark');

	return (
		<div className="hidden sm:flex items-center gap-[14px]">
			{/* GitHub */}
			<a className="ever-nav-icon" href={GITHUB} target="_blank" rel="noopener noreferrer" aria-label="Ever Zero on GitHub">
				<GitHubIcon />
			</a>

			{/* Discord */}
			<a className="ever-nav-icon" href={DISCORD} target="_blank" rel="noopener noreferrer" aria-label="Ever Zero on Discord">
				<DiscordIcon />
			</a>

			{/* Theme toggle */}
			<button
				onClick={toggleColorMode}
				className="ever-nav-icon"
				aria-label={`Switch to ${colorMode === 'dark' ? 'light' : 'dark'} mode`}
			>
				{colorMode === 'dark' ? <SunIcon /> : <MoonIcon />}
			</button>

			{/* Language switch (decorative — English only) */}
			<div className="ever-lang">
				<button className="ever-lang-btn" type="button" aria-haspopup="true" aria-label="Select language">
					<UsFlag /> <Chevron />
				</button>
				<div className="ever-lang-dd" role="menu">
					<a className="ever-lang-item" href="/">
						<UsFlag /> English
					</a>
					<div className="ever-lang-item ever-lang-item--soon">
						Español <span className="ever-soon">Soon</span>
					</div>
					<div className="ever-lang-item ever-lang-item--soon">
						Deutsch <span className="ever-soon">Soon</span>
					</div>
				</div>
			</div>

			{/* Get Started */}
			<a className="ever-getstarted" href="https://one-app.ever.co">
				Get Started →
			</a>
		</div>
	);
};

export default RightMenu;
