// Supply of the heading texts the link index maps anchors with (architecture §9, ADR 0036).
import { describe, expect, it } from 'vitest';
import { asCollectiveId, asPageId } from '../../src/api/types';
import type { PageInfo } from '../../src/api/types';
import { LinkIndex, linksToLocal, linksToRemote } from '../../src/mapping/links';
import type { LinkTarget } from '../../src/mapping/links';
import { extractHeadings, supplyHeadings } from '../../src/sync/headings';
import { Logger } from '../../src/util/logger';
import { FakeDav } from '../fakes/fakeDav';
import { MemoryVault } from '../fakes/memoryVault';

describe('extractHeadings (Text extractHeadings)', () => {
	it('takes the heading texts in document order, without the hash marks and empty ones', () => {
		expect(extractHeadings('# Einleitung\n\n## Überblick zur Größe\n\n###\n\n##  Antrag: stellen? ##\n')).toEqual([
			'Einleitung',
			'Überblick zur Größe',
			'Antrag: stellen?',
		]);
	});

	it('ignores headings in fenced code, in blockquotes and in details, and a hashtag in a word', () => {
		const text = '# Draußen\n\n```\n# Im Code\n```\n\n> # Im Zitat\n\n<details>\n\n# Versteckt\n\n</details>\n\n#tag und #hashtag\n';
		expect(extractHeadings(text)).toEqual(['Draußen']);
	});

	it('keeps emphasis and trailing characters of a heading line as written', () => {
		expect(extractHeadings('## **Wichtig**\n\n## foo#\n')).toEqual(['**Wichtig**', 'foo#']);
	});

	it('skips the frontmatter', () => {
		expect(extractHeadings('---\ntitle: Zeile mit #\n---\n# Danach\n')).toEqual(['Danach']);
	});
});

function page(id: number, title: string, fileName: string): PageInfo {
	return {
		id: asPageId(id), slug: title.replace(/ /g, '-'), title, emoji: null, tags: [], timestamp: 1000, size: 20, fileName,
		filePath: '', collectivePath: '.Collectives/Coll', parentId: asPageId(1), subpageOrder: [], lastUserId: null,
		linkedPageIds: [], trashTimestamp: null,
	};
}

const ZIEL = page(11, 'Ziel', 'Ziel.md');
const QUelle = page(12, 'Quelle', 'Quelle.md');

function targets(): LinkTarget[] {
	return [ZIEL, QUelle].map((p) => ({
		pageId: p.id, collectiveId: asCollectiveId(1), collectiveSlug: 'coll', slug: p.slug, landing: false, title: p.title,
		remotePath: p.fileName, localPath: `Coll/${p.fileName}`, collectivePath: p.collectivePath,
	}));
}

function harness() {
	const vault = new MemoryVault();
	const dav = new FakeDav();
	vault.seedFolder('Coll');
	const index = new LinkIndex(targets());
	return { vault, dav, index, deps: { vault, webdav: dav.webdav, log: new Logger() } };
}

describe('supplyHeadings', () => {
	it('takes the headings of anchor link targets from their notes and maps the anchors', async () => {
		const { vault, index, deps } = harness();
		vault.seed('Coll/Ziel.md', '# Ziel\n\n## Überblick zur Größe\n');
		const links = { index, sourceId: QUelle.id };

		await supplyHeadings('Siehe [Ziel](Ziel.md?fileId=11#h-uberblick-zur-grosse).\n', 'remote', links, deps);

		expect(linksToLocal('Siehe [Ziel](Ziel.md?fileId=11#h-uberblick-zur-grosse).\n', links)).toBe(
			'Siehe [[Coll/Ziel#Überblick zur Größe]].\n',
		);
	});

	it('reads the server text of a target without a note', async () => {
		const { dav, index, deps } = harness();
		dav.serve(ZIEL, '## Antrag stellen\n', '"e1"');
		const links = { index, sourceId: QUelle.id };

		await supplyHeadings('[[Coll/Ziel#Antrag stellen]]\n', 'local', links, deps);

		expect(linksToRemote('[[Coll/Ziel#Antrag stellen]]\n', links)).toBe('[Ziel](Ziel.md?fileId=11#h-antrag-stellen)\n');
	});

	it('takes the headings of a Markdown link target with an anchor from its note', async () => {
		const { vault, index, deps } = harness();
		vault.seed('Coll/Ziel.md', '# Ziel\n\n## Antrag stellen\n');
		const links = { index, sourceId: QUelle.id };

		await supplyHeadings('Siehe [Ziel](Coll/Ziel.md#Antrag%20stellen).\n', 'local', links, deps);

		expect(linksToRemote('Siehe [Ziel](Coll/Ziel.md#Antrag%20stellen).\n', links)).toBe(
			'Siehe [Ziel](Ziel.md?fileId=11#h-antrag-stellen).\n',
		);
	});

	it('keeps the anchors of a target whose text cannot be read', async () => {
		const { index, deps } = harness();
		const links = { index, sourceId: QUelle.id };
		const text = 'Siehe [Ziel](Ziel.md?fileId=11#h-uberblick-zur-grosse).\n';

		await supplyHeadings(text, 'remote', links, deps);

		expect(linksToLocal(text, links)).toBe('Siehe [[Coll/Ziel#h-uberblick-zur-grosse]].\n');
	});

	it('records the headings of the page whose text is read and fetches nothing for links without anchors', async () => {
		const { dav, index, deps } = harness();
		const links = { index, sourceId: QUelle.id };

		await supplyHeadings('# Quelle\n\n## Abschnitt\n\n[[Coll/Ziel]] und [Ziel](Ziel.md?fileId=11)\n', 'remote', links, deps);

		expect(index.get(QUelle.id)?.headings).toEqual(['Quelle', 'Abschnitt']);
		expect(index.get(ZIEL.id)?.headings).toBeUndefined();
		expect(dav.requests).toEqual([]);
	});

	it('fetches nothing for a target without a local file: its links are never converted', async () => {
		const { dav, deps } = harness();
		const index = new LinkIndex([
			{ pageId: ZIEL.id, collectiveId: asCollectiveId(1), collectiveSlug: 'coll', slug: 'ziel', landing: false, title: 'Ziel', remotePath: 'Ziel.md', localPath: null, collectivePath: '.Collectives/Coll' },
			{ pageId: QUelle.id, collectiveId: asCollectiveId(1), collectiveSlug: 'coll', slug: 'Quelle', landing: false, title: 'Quelle', remotePath: 'Quelle.md', localPath: 'Coll/Quelle.md', collectivePath: '.Collectives/Coll' },
		]);
		const links = { index, sourceId: QUelle.id };

		await supplyHeadings('Siehe [Ziel](Ziel.md?fileId=11#h-uberblick-zur-grosse).\n', 'remote', links, deps);

		expect(index.get(ZIEL.id)?.headings).toBeUndefined();
		expect(dav.requests).toEqual([]);
	});
});