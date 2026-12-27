import type { Config } from '@docusaurus/types';
import { themes as prismThemes } from 'prism-react-renderer';

const SENTRY_DNS = process.env.NEXT_PUBLIC_SENTRY_DNS || null;
const ALGOLIA_APP_ID = process.env.ALGOLIA_APP_ID || null;
const ALGOLIA_API_KEY = process.env.ALGOLIA_API_KEY || null;
const ALGOLIA_INDEX_NAME = process.env.ALGOLIA_INDEX_NAME || null;
const HAS_ALGOLIA_CREDENTIALS = ALGOLIA_APP_ID && ALGOLIA_API_KEY && ALGOLIA_INDEX_NAME;
require('dotenv').config();
/** @type {import('@docusaurus/types').Config} */
const config: Config = {
	themes: [
		[
			'@easyops-cn/docusaurus-search-local',
			/** @type {import("@easyops-cn/docusaurus-search-local").PluginOptions} */
			{
				hashed: true,
				language: ['en'],
				highlightSearchTermsOnTargetPage: true,
				explicitSearchResultPath: true,
				docsRouteBasePath: '/',
				docsDir: '../../docs'
			}
		],
		'@docusaurus/theme-mermaid'
	],
	plugins: [
		SENTRY_DNS &&
			process.env.NODE_ENV === 'production' && [
				'docusaurus-plugin-sentry',
				{
					DSN: process.env.NEXT_PUBLIC_SENTRY_DNS
				}
			]
	],
	title: 'Ever Zero', // Title for your website.
	tagline: 'The AI-native web framework',
	favicon: 'img/favicon.svg',
	// Set the production Url of your site here
	url: 'https://zero-docs.ever.co', // Your website URL
	// Set the /<baseUrl>/ pathname under which your site is served
	// For GitHub pages deployment, it is often '/<projectName>/'
	baseUrl: '/',

	// GitHub pages deployment config.
	// If you aren't using GitHub pages, you don't need these.
	organizationName: 'ever-co',
	// Used for publishing and more
	projectName: 'zero',

	// Fail the docs build on a broken internal link so a bad cross-reference is caught in CI
	// (the build smoke), not shipped. `'throw'` is Docusaurus's hard-error level for onBrokenLinks
	// (the validated enum is ignore|log|warn|throw). Markdown-link checking stays a warning (below).
	onBrokenLinks: 'throw',
	markdown: {
		format: 'detect',
		mermaid: true,
		hooks: {
			onBrokenMarkdownLinks: 'warn'
		}
	},
	// Docusaurus built-in field — name is fixed by the framework.
	staticDirectories: ['static'],
	// Even if you don't use internationalization, you can use this field to set
	// useful metadata like html lang.
	i18n: {
		path: 'i18n',
		defaultLocale: 'en',
		locales: ['en']
	},
	presets: [
		[
			'classic',
			/** @type {import('@docusaurus/preset-classic').Options} */
			{
				blog: false,
				docs: {
					sidebarPath: './sidebarsPlatform.ts',
					path: '../../docs/',
					routeBasePath: '/',
					editUrl: 'https://github.com/ever-co/zero/tree/develop/',
					// CRITICAL: the docs/specs dirs are named `001-plugin-kernel` etc.
					// Docusaurus would otherwise strip the numeric prefixes from
					// ids/routes and break every spec link.
					numberPrefixParser: false
				},
				theme: {
					customCss: './src/css/custom.css'
				}
			}
		]
	],
	themeConfig:
		/** @type {import('@docusaurus/preset-classic').ThemeConfig} */
		{
			// Replace with your project's social card
			image: '/img/ever.svg',

			colorMode: {
				defaultMode: 'dark'
			},
			navbar: {
				style: 'dark',
				title: '',
				logo: {
					alt: 'Ever Zero',
					srcDark: '/img/ever.svg',
					src: 'img/ever-dark.svg'
				},
				items: [
					// Header nav menu intentionally removed: the header is just
					// logo · centered search · actions. GitHub stays (RightMenu reads it).
					{
						href: 'https://github.com/ever-co/zero',
						label: 'GitHub',
						position: 'right',
						className: 'header-github-link'
					}
				]
			},
			footer: {
				style: 'dark',
				logo: {
					src: '/img/ever.svg',
					height: 40
				},
				links: [
					{
						title: 'Docs',
						items: [
							{
								label: 'Home',
								to: '/'
							},
							{
								label: 'Getting Started',
								to: '/getting-started'
							},
							{
								label: 'Architecture',
								to: '/architecture'
							},
							{
								label: 'Packages',
								to: '/packages'
							},
							{
								label: 'The 0 CLI',
								to: '/cli'
							},
							{
								label: 'Examples',
								to: '/examples'
							}
						]
					},
					{
						title: 'More',
						items: [
							{
								label: 'GitHub',
								href: 'https://github.com/ever-co/zero'
							},
							{
								label: 'Specs',
								to: '/specs/'
							},
							{
								label: 'Design',
								to: '/design/'
							}
						]
					}
				],
				copyright: `Copyright © 2026 Ever Co. LTD. Released under the Apache License 2.0.`
			},
			algolia: HAS_ALGOLIA_CREDENTIALS
				? {
						// The application ID provided by Algolia
						appId: process.env.ALGOLIA_APP_ID,

						// Public API key: it is safe to commit it
						apiKey: process.env.ALGOLIA_API_KEY,

						// The index name to query
						indexName: process.env.ALGOLIA_INDEX_NAME,

						// Optional: see doc section below
						contextualSearch: true,

						// Optional: Replace parts of the item URLs from Algolia.
						replaceSearchResultPathname: undefined,

						// Optional: Algolia search parameters
						searchParameters: {},

						// Optional: path for search page that enabled by default (`false` to disable it)
						searchPagePath: 'search',

						// Optional: whether the insights feature is enabled or not on Docsearch (`false` by default)
						insights: false
					}
				: undefined,
			prism: {
				theme: prismThemes.github,
				darkTheme: prismThemes.dracula
			}
		},
	customFields: {
		footerData: {
			description:
				'Ever Zero™ - The AI-native Web & Agent Framework. Agent renders each response on demand, grounded in a Git data repo of facts.',
			socialLinks: [
				{
					title: 'GitHub',
					href: 'https://github.com/ever-co/zero',
					icon: 'github'
				},
				{
					title: 'Discord',
					href: 'https://discord.gg/hKQfn4j',
					icon: 'discord'
				}
			],
			companyInfo: {
				copyright: '© 2026 Ever Co. LTD. All rights reserved.',
				disclaimer: 'Ever® and Ever Zero™ are trademarks of Ever Co. LTD.',
				legalLinks: [
					{
						text: 'Apache License 2.0',
						href: 'https://github.com/ever-co/zero/blob/develop/LICENSE'
					},
					{
						text: 'Specs',
						href: 'https://github.com/ever-co/zero/tree/develop/docs/specs'
					},
					{
						text: 'Design',
						href: 'https://github.com/ever-co/zero/tree/develop/docs/design'
					}
				]
			}
		}
	}
};

export default config;
