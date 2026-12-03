import { afterEach, describe, expect, it, vi } from "vitest";
import { matchAnimeThemes } from "./anime-themes";
import { fetchAnimeThemes } from "../anime-themes-provider";

const track = { id: 1, slug: "OP1", type: "OP", song: { title: "Opening", artists: [{ name: "Artist" }] }, animethemeentries: [{ videos: [{ audio: { link: "https://a.animethemes.moe/song.ogg" }, link: "https://v.animethemes.moe/song.webm" }] }] };
const anime = (name: string, year = 2013, synonyms: string[] = [], format = "TV") => ({ name, year, media_format: format, animesynonyms: synonyms.map(text => ({ text })), animethemes: [track] });
const payload = (...entries: ReturnType<typeof anime>[]) => ({ search: { anime: entries } });
const graphAnime = (name = "Air", year = 2005) => ({
  id: 1, title: { romaji: name, english: name, native: null }, year, format: "TV", synonyms: [],
  animethemes: [{ id: 1, slug: "OP1", type: "OP", song: {
    title: { romaji: "Opening", native: null },
    performances: [{ alias: null as string | null, artist: { name: { main: "Artist" } } }],
  }, animethemeentries: [{ videos: { nodes: [{ link: "https://v.animethemes.moe/song.webm", audio: { link: "https://a.animethemes.moe/song.ogg" } }] } }] }],
});
const graphPayload = (entries = [graphAnime()], hasMorePages = false) => ({data: {animePagination: {data: entries, paginatorInfo: {hasMorePages}}}});
afterEach(() => vi.unstubAllGlobals());

describe("AnimeThemes identity and franchise", () => {
  it("matches an English synonym and groups official later TV seasons, excluding older adaptations, films and prefix collisions", () => {
    const data = payload(anime("Shingeki no Kyojin", 2013, ["Attack on Titan"]), anime("Shingeki no Kyojin Season 2", 2017), anime("Shingeki no Kyojin: The Final Season", 2020), anime("Shingeki no Kyojin", 2000), anime("Shingeki no Kyojin Movie", 2014, [], "MOVIE"), anime("Shingeki no Kyojinz", 2018));
    expect(matchAnimeThemes(data, "Attack on Titan", 2013).map(g => g.year)).toEqual([2013, 2017, 2020]);
  });
  it("rejects unrelated fuzzy matches and short substring coincidences", () => {
    expect(matchAnimeThemes(payload(anime("Heion Sedai no Idaten-tachi")), "Idaten Jump")).toEqual([]);
    expect(matchAnimeThemes(payload(anime("Fairy Tail")), "Air")).toEqual([]);
    expect(matchAnimeThemes(payload(anime("Air")), "Air")).toHaveLength(1);
    expect(matchAnimeThemes(payload(anime("Air",2005), anime("Air Gear",2006)), "Air",2005).map(g=>g.name)).toEqual(["Air"]);
  });
  it("distinguishes a legitimate empty result from malformed provider data", () => {
    expect(matchAnimeThemes({ search: { anime: [] } }, "Unknown")).toEqual([]);
    expect(() => matchAnimeThemes({ error: "maintenance" }, "Unknown")).toThrow();
    expect(() => matchAnimeThemes({ search: { anime: [null] } }, "Unknown")).toThrow();
  });
  it("uses a playable variant when the first entry has no video", () => {
    const entry = anime("Air");entry.animethemes[0] = { ...track, animethemeentries: [{ videos: [] }, ...track.animethemeentries] };
    expect(matchAnimeThemes(payload(entry), "Air")[0].tracks[0].audioUrl).toContain("song.ogg");
  });
});

describe("Optional provider boundary", () => {
  it("returns validated tracks without waiting for artwork", async () => {
    const fetch = vi.fn().mockImplementation(async()=>Response.json(graphPayload()));vi.stubGlobal("fetch", fetch);
    expect((await fetchAnimeThemes("Air", 2005))[0].tracks[0]).toMatchObject({ label: "OP1", cover: null });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toBe("https://graphql.animethemes.moe/");
    expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(fetch.mock.calls[0][1].method).toBe("POST");
    expect(fetch.mock.calls[0][1].headers["User-Agent"]).toContain("HEGON");
    expect(JSON.parse(fetch.mock.calls[0][1].body).variables.search).toBe("Air");
    expect(JSON.parse(fetch.mock.calls[1][1].body).variables.name).toBe("air%");
    expect(fetch.mock.calls[0][1].signal).toBe(fetch.mock.calls[1][1].signal);
  });
  it("rejects GraphQL errors even when HTTP succeeds with partial data", async () => {
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({...graphPayload(),errors:[{message:"Unavailable"}]})));
    await expect(fetchAnimeThemes("Air",2005)).rejects.toThrow();
  });
  it("returns empty for no verified identity without fetching another franchise", async () => {
    const fetch=vi.fn().mockResolvedValue(Response.json(graphPayload([graphAnime("Fairy Tail")])));vi.stubGlobal("fetch",fetch);
    await expect(fetchAnimeThemes("Air",null)).resolves.toEqual([]);expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("follows root pages instead of silently truncating the search", async () => {
    const fetch=vi.fn().mockResolvedValueOnce(Response.json(graphPayload([],true)))
      .mockResolvedValueOnce(Response.json(graphPayload()))
      .mockResolvedValueOnce(Response.json(graphPayload()));vi.stubGlobal("fetch",fetch);
    expect(await fetchAnimeThemes("Air",2005)).toHaveLength(1);
    expect(JSON.parse(fetch.mock.calls[1][1].body).variables.page).toBe(2);
  });
  it("rejects an incomplete nested catalogue instead of caching the first hundred themes", async () => {
    const entry=graphAnime();entry.animethemes=Array.from({length:100},()=>entry.animethemes[0]);
    const fetch=vi.fn().mockResolvedValueOnce(Response.json(graphPayload())).mockResolvedValueOnce(Response.json(graphPayload([entry])));vi.stubGlobal("fetch",fetch);
    await expect(fetchAnimeThemes("Air",2005)).rejects.toThrow("Incomplete theme catalogue");
  });
  it("uses English title identity and performer aliases while preserving the UI contract", async () => {
    const entry=graphAnime("Shingeki no Kyojin",2013);entry.title.english="Attack on Titan";
    entry.animethemes[0].song.performances[0].alias="Alias";
    const fetch=vi.fn().mockImplementation(async()=>Response.json(graphPayload([entry])));vi.stubGlobal("fetch",fetch);
    expect(await fetchAnimeThemes("Attack on Titan",2013)).toMatchObject([{name:"Shingeki no Kyojin",tracks:[{artist:"Alias",audioUrl:"https://a.animethemes.moe/song.ogg",videoUrl:"https://v.animethemes.moe/song.webm"}]}]);
  });
  it.each([{errors:[{message:"unavailable"}]},{data:null},{data:{animePagination:{data:[]}}}])("rejects malformed or unavailable GraphQL envelopes", async body=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json(body)));
    await expect(fetchAnimeThemes("Air",2005)).rejects.toThrow();
  });
  it("rejects endless pagination within its bounded request budget",async()=>{
    const fetch=vi.fn().mockImplementation(async()=>Response.json(graphPayload([],true)));vi.stubGlobal("fetch",fetch);
    await expect(fetchAnimeThemes("Air",null)).rejects.toThrow("bounded pagination");
    expect(fetch).toHaveBeenCalledTimes(5);
  });
  it("does not return an empty success if the family lookup fails",async()=>{
    const fetch=vi.fn().mockResolvedValueOnce(Response.json(graphPayload())).mockResolvedValueOnce(new Response(null,{status:503}));vi.stubGlobal("fetch",fetch);
    await expect(fetchAnimeThemes("Air",2005)).rejects.toThrow();
  });
  it.each([503, 404, 429])("does not convert HTTP %s into a cached empty catalogue or retry it", async status => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status }));vi.stubGlobal("fetch", fetch);
    await expect(fetchAnimeThemes("Air", null)).rejects.toThrow();expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([new TypeError("network"), new DOMException("timed out", "TimeoutError")])("contains network/timeout failure at the boundary", async error => {
    const fetch = vi.fn().mockRejectedValue(error);vi.stubGlobal("fetch", fetch);
    await expect(fetchAnimeThemes("Air", null)).rejects.toThrow();expect(fetch).toHaveBeenCalledTimes(1);
  });
});

it("keeps non-Latin identities distinct rather than normalizing both to an empty string",()=>{
 expect(matchAnimeThemes(payload(anime("\u65e5\u672c")),"\u65e5\u672c")).toHaveLength(1);
 expect(matchAnimeThemes(payload(anime("\u65e5\u672c")),"\u4e2d\u56fd")).toEqual([]);
 expect(matchAnimeThemes(payload(anime("Air")),"...")).toEqual([]);
});
