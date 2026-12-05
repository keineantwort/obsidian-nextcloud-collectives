import { describe, expect, it } from 'vitest';
import { asCollectiveId, asPageId } from '../../src/api/types';
import { canonicalRemote } from '../../src/mapping/frontmatter';
import { LinkIndex, linksToLocal, linksToRemote } from '../../src/mapping/links';
import type { LinkContext, LinkTarget } from '../../src/mapping/links';
import { sha256Hex } from '../../src/util/hash';

interface AnchorTarget extends LinkTarget {
	headings?: string[];
}

function target(id: number, over: Partial<AnchorTarget> & Pick<AnchorTarget, 'title' | 'remotePath' | 'localPath'>): AnchorTarget {
	return { pageId: asPageId(id), collectiveId: asCollectiveId(1), collectiveSlug: 'Handbuch', slug: over.title.replace(/ /g, '-'), landing: false, ...over };
}

const pages: AnchorTarget[] = [
	target(98, { title: 'Prozesse', remotePath: 'Prozesse/Readme.md', localPath: 'Handbuch/Prozesse/Prozesse.md', headings: ['Abschnitt', 'Abschnitt'] }),
	target(100, {
		title: 'Urlaub',
		remotePath: 'Prozesse/Urlaub.md',
		localPath: 'Handbuch/Prozesse/Urlaub.md',
		headings: ['Überblick zur Größe', 'Antrag stellen', 'Antrag: stellen?', 'Größe & Umfang!'],
	}),
	target(101, { title: 'Onboarding', remotePath: 'Onboarding.md', localPath: 'Handbuch/Onboarding.md', headings: [] }),
	target(104, { title: 'Altbestand', remotePath: 'Altbestand.md', localPath: 'Handbuch/Altbestand.md' }),
];
const index = new LinkIndex(pages);
const from = (id: number): LinkContext => ({ index, sourceId: asPageId(id) });

describe('linksToLocal: heading anchors', () => {
	it('maps the anchor of Überblick zur Größe to the heading text', () => {
		expect(linksToLocal('[Urlaub](Prozesse/Urlaub.md?fileId=100#h-uberblick-zur-grosse)', from(101))).toBe('[[Handbuch/Prozesse/Urlaub#Überblick zur Größe]]');
	});

	it('maps the anchor of Antrag stellen to the heading text', () => {
		expect(linksToLocal('[Urlaub](Prozesse/Urlaub.md?fileId=100#h-antrag-stellen)', from(101))).toBe('[[Handbuch/Prozesse/Urlaub#Antrag stellen]]');
	});

	it('maps the later anchor to the heading text with a colon and a question mark', () => {
		expect(linksToLocal('[Urlaub](Prozesse/Urlaub.md?fileId=100#h-antrag-stellen--1)', from(101))).toBe('[[Handbuch/Prozesse/Urlaub#Antrag: stellen?]]');
	});

	it('maps the anchor to the heading text with umlaut, ampersand and exclamation mark', () => {
		expect(linksToLocal('[Urlaub](Prozesse/Urlaub.md?fileId=100#h-grosse-umfang)', from(101))).toBe('[[Handbuch/Prozesse/Urlaub#Größe & Umfang!]]');
	});

	it('maps the anchor of the first of duplicate headings to the heading text', () => {
		expect(linksToLocal('[Prozesse](Prozesse/Readme.md?fileId=98#h-abschnitt)', from(101))).toBe('[[Handbuch/Prozesse/Prozesse#Abschnitt]]');
	});

	it('keeps the anchor of a later duplicate that no heading link can address', () => {
		expect(linksToLocal('[Prozesse](Prozesse/Readme.md?fileId=98#h-abschnitt--1)', from(101))).toBe('[[Handbuch/Prozesse/Prozesse#h-abschnitt--1]]');
	});

	it('keeps unknown anchors', () => {
		const text = '[Prozesse](Prozesse/Readme.md?fileId=98#h-gibt-es-nicht) und [Prozesse](Prozesse/Readme.md?fileId=98#gibtsnicht)';
		expect(linksToLocal(text, from(101))).toBe('[[Handbuch/Prozesse/Prozesse#h-gibt-es-nicht]] und [[Handbuch/Prozesse/Prozesse#gibtsnicht]]');
	});

	it('keeps anchors when the target page headings are not known', () => {
		expect(linksToLocal('[Altbestand](Altbestand.md?fileId=104#h-uberblick-zur-grosse)', from(101))).toBe('[[Handbuch/Altbestand#h-uberblick-zur-grosse]]');
	});
});

describe('linksToRemote: heading anchors', () => {
	it('writes the server anchor for Überblick zur Größe', () => {
		expect(linksToRemote('[[Handbuch/Prozesse/Urlaub#Überblick zur Größe]]', from(101))).toBe('[Urlaub](Prozesse/Urlaub.md?fileId=100#h-uberblick-zur-grosse)');
	});

	it('writes the server anchor for Antrag stellen', () => {
		expect(linksToRemote('[[Handbuch/Prozesse/Urlaub#Antrag stellen]]', from(101))).toBe('[Urlaub](Prozesse/Urlaub.md?fileId=100#h-antrag-stellen)');
	});

	it('writes the later server anchor for the heading with a colon and a question mark', () => {
		expect(linksToRemote('[[Handbuch/Prozesse/Urlaub#Antrag: stellen?]]', from(101))).toBe('[Urlaub](Prozesse/Urlaub.md?fileId=100#h-antrag-stellen--1)');
	});

	it('writes the server anchor for the heading with umlaut, ampersand and exclamation mark', () => {
		expect(linksToRemote('[[Handbuch/Prozesse/Urlaub#Größe & Umfang!]]', from(101))).toBe('[Urlaub](Prozesse/Urlaub.md?fileId=100#h-grosse-umfang)');
	});

	it('writes the first server anchor for a duplicate heading text', () => {
		expect(linksToRemote('[[Handbuch/Prozesse/Prozesse#Abschnitt]]', from(101))).toBe('[Prozesse](Prozesse/Readme.md?fileId=98#h-abschnitt)');
	});

	it('keeps a heading link without a matching heading', () => {
		expect(linksToRemote('[[Handbuch/Prozesse/Prozesse#Gibtsnicht]]', from(101))).toBe('[Prozesse](Prozesse/Readme.md?fileId=98#Gibtsnicht)');
	});

	it('keeps the heading when the target page headings are not known', () => {
		expect(linksToRemote('[[Handbuch/Altbestand#Überblick zur Größe]]', from(101))).toBe('[Altbestand](Altbestand.md?fileId=104#%C3%9Cberblick%20zur%20Gr%C3%B6%C3%9Fe)');
	});
});

describe('round trip with heading anchors (architecture §9.3)', () => {
	const remoteFixtures = [
		'[Urlaub](Prozesse/Urlaub.md?fileId=100#h-uberblick-zur-grosse)',
		'[Urlaub](Prozesse/Urlaub.md?fileId=100#h-antrag-stellen)',
		'[Urlaub](Prozesse/Urlaub.md?fileId=100#h-antrag-stellen--1)',
		'[Urlaub](Prozesse/Urlaub.md?fileId=100#h-grosse-umfang)',
		'[freie Tage](Prozesse/Urlaub.md?fileId=100#h-antrag-stellen--1)',
		'[Prozesse](Prozesse/Readme.md?fileId=98#h-abschnitt)',
		'[Prozesse](Prozesse/Readme.md?fileId=98#h-abschnitt--1)',
		'[Prozesse](Prozesse/Readme.md?fileId=98#h-gibt-es-nicht)',
	];
	const localFixtures = [
		'[[Handbuch/Prozesse/Urlaub#Überblick zur Größe]]',
		'[[Handbuch/Prozesse/Urlaub#Antrag stellen]]',
		'[[Handbuch/Prozesse/Urlaub#Antrag: stellen?]]',
		'[[Handbuch/Prozesse/Urlaub#Größe & Umfang!]]',
		'[[Handbuch/Prozesse/Prozesse#Abschnitt]]',
		'[[Handbuch/Prozesse/Prozesse#h-abschnitt--1]]',
		'[[Handbuch/Prozesse/Prozesse#Gibtsnicht]]',
	];

	it.each(remoteFixtures)('toRemote(toLocal(x)) == x: %s', (remote) => {
		expect(linksToRemote(linksToLocal(remote, from(101)), from(101))).toBe(remote);
	});

	it.each(localFixtures)('toLocal(toRemote(y)) == y: %s', (local) => {
		expect(linksToLocal(linksToRemote(local, from(101)), from(101))).toBe(local);
	});
});

describe('stable hashes with heading anchors', () => {
	it('gives the note spelling and the server anchor spelling the same hash', async () => {
		const note = 'Siehe [[Handbuch/Prozesse/Urlaub#Überblick zur Größe]]';
		const remote = 'Siehe [Urlaub](Prozesse/Urlaub.md?fileId=100#h-uberblick-zur-grosse)';
		expect(linksToRemote(note, from(101))).toBe(canonicalRemote(remote, from(101)));
		expect(await sha256Hex(linksToRemote(note, from(101)))).toBe(await sha256Hex(canonicalRemote(remote, from(101))));
	});
});

describe('two heading texts with the same slug base (architecture §9.2)', () => {
	const pairIndex = new LinkIndex([
		target(98, { title: 'Prozesse', remotePath: 'Prozesse/Readme.md', localPath: 'Handbuch/Prozesse/Prozesse.md', headings: ['A B', 'A-B'] }),
		target(101, { title: 'Onboarding', remotePath: 'Onboarding.md', localPath: 'Handbuch/Onboarding.md' }),
	]);
	const fromPair = (id: number): LinkContext => ({ index: pairIndex, sourceId: asPageId(id) });

	it('maps the first of the pair, under exact and separator-insensitive lookup alike', () => {
		expect(linksToLocal('[Prozesse](Prozesse/Readme.md?fileId=98#h-a-b)', fromPair(101))).toBe('[[Handbuch/Prozesse/Prozesse#A B]]');
		expect(linksToRemote('[[Handbuch/Prozesse/Prozesse#A B]]', fromPair(101))).toBe('[Prozesse](Prozesse/Readme.md?fileId=98#h-a-b)');
	});

	it('keeps the anchor of the later heading, whose wikilink spelling a lookup could take for the first', () => {
		expect(linksToLocal('[Prozesse](Prozesse/Readme.md?fileId=98#h-a-b--1)', fromPair(101))).toBe('[[Handbuch/Prozesse/Prozesse#h-a-b--1]]');
		expect(linksToRemote('[[Handbuch/Prozesse/Prozesse#A-B]]', fromPair(101))).toBe('[Prozesse](Prozesse/Readme.md?fileId=98#A-B)');
	});
});

describe('heading texts a wikilink cannot express (architecture §9.2)', () => {
	const pipeIndex = new LinkIndex([
		target(98, { title: 'Prozesse', remotePath: 'Prozesse/Readme.md', localPath: 'Handbuch/Prozesse/Prozesse.md', headings: ['Eingabe | Ausgabe', 'Abschnitt'] }),
		target(101, { title: 'Onboarding', remotePath: 'Onboarding.md', localPath: 'Handbuch/Onboarding.md' }),
	]);
	const fromPipe = (id: number): LinkContext => ({ index: pipeIndex, sourceId: asPageId(id) });

	it('keeps the anchor of a heading whose text contains a bar', () => {
		expect(linksToLocal('[Prozesse](Prozesse/Readme.md?fileId=98#h-eingabe-ausgabe)', fromPipe(101))).toBe('[[Handbuch/Prozesse/Prozesse#h-eingabe-ausgabe]]');
		expect(linksToRemote('[Prozesse](Handbuch/Prozesse/Prozesse.md#Eingabe%20%7C%20Ausgabe)', fromPipe(101))).toBe('[Prozesse](Prozesse/Readme.md?fileId=98#Eingabe%20%7C%20Ausgabe)');
	});
});

describe('headings that differ only in case (architecture §9.2)', () => {
	const caseIndex = new LinkIndex([
		target(98, { title: 'Prozesse', remotePath: 'Prozesse/Readme.md', localPath: 'Handbuch/Prozesse/Prozesse.md', headings: ['Foo', 'foo'] }),
		target(101, { title: 'Onboarding', remotePath: 'Onboarding.md', localPath: 'Handbuch/Onboarding.md' }),
	]);
	const fromCase = (id: number): LinkContext => ({ index: caseIndex, sourceId: asPageId(id) });

	it('maps the first heading and keeps the later one, like the space/hyphen pair', () => {
		expect(linksToLocal('[Prozesse](Prozesse/Readme.md?fileId=98#h-foo)', fromCase(101))).toBe('[[Handbuch/Prozesse/Prozesse#Foo]]');
		expect(linksToLocal('[Prozesse](Prozesse/Readme.md?fileId=98#h-foo--1)', fromCase(101))).toBe('[[Handbuch/Prozesse/Prozesse#h-foo--1]]');
		expect(linksToRemote('[[Handbuch/Prozesse/Prozesse#Foo]]', fromCase(101))).toBe('[Prozesse](Prozesse/Readme.md?fileId=98#h-foo)');
		expect(linksToRemote('[[Handbuch/Prozesse/Prozesse#foo]]', fromCase(101))).toBe('[Prozesse](Prozesse/Readme.md?fileId=98#foo)');
	});
});