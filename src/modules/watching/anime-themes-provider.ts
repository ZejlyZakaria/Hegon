import { animeThemesFranchise, matchAnimeThemes } from "./lib/anime-themes";

const ENDPOINT = "https://graphql.animethemes.moe/";
const IDENTITY = `id title { romaji english native } year format synonyms { text }`;
const SEARCH = `query ThemeSearch($search: String!, $page: Int!) {
  animePagination(search: $search, first: 50, page: $page) {
    paginatorInfo { hasMorePages } data { ${IDENTITY} }
  }
}`;
const THEMES = `query ThemeFamily($name: String!, $page: Int!) {
  animePagination(titleRomaji_like: $name, format: TV, first: 50, page: $page) {
    paginatorInfo { hasMorePages }
    data {
      ${IDENTITY}
      animethemes(first: 100, type_in: [OP, ED]) {
        id slug type
        song { title { romaji native } performances(first: 100) { alias artist { name { main } } } }
        animethemeentries(first: 100) {
          videos(first: 10) { nodes { link audio { link } } }
        }
      }
    }
  }
}`;

interface GraphAnime {
  id: number;
  title: { romaji: string | null; english: string | null; native: string | null };
  year: number | null;
  format: string;
  synonyms: { text: string }[];
  animethemes?: {
    id: number; slug: string; type: string;
    song: { title: { romaji: string | null; native: string | null }; performances: { alias: string | null; artist: { name: { main: string } } }[] } | null;
    animethemeentries: { videos: { nodes: { link: string | null; audio: { link: string | null } | null }[] } }[];
  }[];
}

// HTTP 200 with GraphQL errors/partial data must never become a cached catalogue.
async function readPages(query: string, variables: Record<string, string>, signal: AbortSignal) {
  const entries: GraphAnime[] = [];
  for (let page = 1; page <= 5; page++) {
    const response = await fetch(ENDPOINT, {
      method: "POST", signal, cache: "no-store",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "HEGON/1.0 (https://hegon.fr)" },
      body: JSON.stringify({ query, variables: { ...variables, page } }),
    });
    if (!response.ok) throw new Error("AnimeThemes unavailable");
    const body = await response.json();
    const result = body?.data?.animePagination;
    if (body.errors != null && (!Array.isArray(body.errors) || body.errors.length > 0) ||
        !Array.isArray(result?.data) || typeof result?.paginatorInfo?.hasMorePages !== "boolean") {
      throw new Error("Malformed AnimeThemes GraphQL response");
    }
    entries.push(...result.data);
    if (!result.paginatorInfo.hasMorePages) return entries;
  }
  throw new Error("AnimeThemes catalogue exceeds bounded pagination");
}

function normalized(anime: GraphAnime) {
  if (!anime || !Number.isInteger(anime.id) || !anime.title ||
      ![anime.title.romaji, anime.title.english, anime.title.native].some(t => typeof t === "string" && t.length > 0) ||
      typeof anime.format !== "string" || !Array.isArray(anime.synonyms)) throw new Error("Malformed anime identity");
  return {
    name: anime.title.romaji ?? anime.title.english ?? anime.title.native!,
    year: anime.year, media_format: anime.format,
    animesynonyms: [...anime.synonyms, ...[anime.title.english, anime.title.native].filter((text): text is string => !!text).map(text => ({text}))],
    animethemes: anime.animethemes?.map(theme => {
      if (!Array.isArray(theme.animethemeentries) || theme.animethemeentries.length >= 100) throw new Error("Incomplete theme entries");
      const performances = theme.song?.performances ?? [];
      if (performances.length >= 100) throw new Error("Incomplete song credits");
      return {
        id: theme.id, slug: theme.slug, type: theme.type,
        song: theme.song ? {
          title: theme.song.title.romaji ?? theme.song.title.native ?? theme.slug,
          artists: [...new Set(performances.map(p => p.alias || p.artist.name.main))].map(name => ({ name })),
        } : null,
        animethemeentries: theme.animethemeentries.map(entry => {
          if (!Array.isArray(entry.videos?.nodes)) throw new Error("Malformed theme videos");
          return { videos: entry.videos.nodes };
        }),
      };
    }),
  };
}

/** Fixed provider, one bounded deadline, batch franchise read; saved favorites keep their keys. */
export async function fetchAnimeThemes(title: string, year: number | null) {
  const signal = AbortSignal.timeout(7000);
  const search = await readPages(SEARCH, { search: title }, signal);
  const identity = { search: { anime: search.map(normalized) } };
  const family = animeThemesFranchise(identity, title, year);
  if (!family) return [];
  const name = family.base.replace(/[\\%_]/g, "\\$&") + "%";
  const entries = await readPages(THEMES, { name }, signal);
  if (entries.some(a => !Array.isArray(a.animethemes) || a.animethemes.length >= 100)) throw new Error("Incomplete theme catalogue");
  return matchAnimeThemes({ search: { anime: entries.map(normalized) } }, title, year);
}
