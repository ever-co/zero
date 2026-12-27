import React, { JSX, useState, useEffect } from 'react';
import SearchBar from '@theme/SearchBar';
import Logo from './Logo';
import MobileMenu from './MobileMenu';
import RightMenu from './RightMenu';

function Navbar(): JSX.Element {
	const [isScrolled, setIsScrolled] = useState(false);

	useEffect(() => {
		const handleScroll = () => {
			setIsScrolled(window.scrollY > 10);
		};

		window.addEventListener('scroll', handleScroll, { passive: true });
		return () => window.removeEventListener('scroll', handleScroll);
	}, []);

	return (
		<header
			className={`navbar sticky top-0 inset-x-0 z-[100] flex items-center min-h-[3.5rem] w-full py-2 text-sm transition-all duration-300 bg-white dark:bg-[#0a0a0b] border-b ${
				isScrolled
					? 'border-gray-200 dark:border-[#222228] backdrop-blur-xl bg-white/95 dark:bg-[#0a0a0b]/85'
					: 'border-transparent'
			}`}
		>
			<nav className="w-full mx-auto px-4 sm:px-6 max-w-[1400px] flex items-center justify-between gap-4">
				{/* Logo */}
				<div className="relative z-[100] flex items-center shrink-0">
					<Logo />
				</div>

				{/* Centered search (replaces the old Home/Help nav pill) */}
				<div className="hidden sm:flex flex-1 justify-center px-4 navbar-center-search">
					<SearchBar />
				</div>

				{/* Right Menu & Mobile Menu */}
				<div className="flex items-center gap-3">
					<RightMenu />
					<MobileMenu />
				</div>
			</nav>
		</header>
	);
}

export default React.memo(Navbar);
