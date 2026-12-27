import React, { useState } from 'react';
import { useColorMode } from '@docusaurus/theme-common';

/**
 * Footer theme switch — the SAME control as the family docs' (Mintlify) footer:
 * three small icon buttons System / Light / Dark, the active one boxed.
 * "System" clears the stored preference (Docusaurus setColorMode(null)).
 */
type Choice = 'system' | 'light' | 'dark';

function storedChoice(): Choice {
	if (typeof window === 'undefined') return 'system';
	try {
		const s = window.localStorage.getItem('theme');
		return s === 'light' || s === 'dark' ? s : 'system';
	} catch {
		return 'system';
	}
}

export function ThemeToggle(): React.ReactElement {
	const { setColorMode } = useColorMode();
	const [choice, setChoice] = useState<Choice>(storedChoice);

	const pick = (c: Choice) => {
		setChoice(c);
		if (c === 'system') {
			try {
				// Docusaurus: null resets to the system preference.
				(setColorMode as unknown as (v: string | null) => void)(null);
			} catch {
				const dark = typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
				setColorMode(dark ? 'dark' : 'light');
			}
		} else {
			setColorMode(c);
		}
	};

	const btn = (c: Choice, label: string, icon: React.ReactNode) => (
		<button
			type="button"
			aria-label={`${label} theme`}
			aria-pressed={choice === c}
			className={`ever-foot-theme-btn${choice === c ? ' is-active' : ''}`}
			onClick={() => pick(c)}
		>
			{icon}
		</button>
	);

	return (
		<div className="ever-foot-theme" role="group" aria-label="Theme">
			{btn(
				'system',
				'System',
				<svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
					<rect x="2" y="4" width="20" height="13" rx="2" />
					<path d="M8 21h8M12 17v4" />
				</svg>
			)}
			{btn(
				'light',
				'Light',
				<svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
					<circle cx="12" cy="12" r="4" />
					<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
				</svg>
			)}
			{btn(
				'dark',
				'Dark',
				<svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
					<path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
				</svg>
			)}
		</div>
	);
}
