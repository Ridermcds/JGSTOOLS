import type { CatalogGameItem } from "../types/app";

export type VvipGenreCategory =
  | "all"
  | "action-rpg"
  | "open-world"
  | "horror-survival"
  | "racing-sports"
  | "indie-coop";

export interface CuratedVvipGame extends CatalogGameItem {
  tagline?: string;
  category: Exclude<VvipGenreCategory, "all">;
}

export const VVIP_GENRE_FILTERS: Array<{
  id: VvipGenreCategory;
  label: string;
}> = [
  { id: "all", label: "Semua" },
  { id: "action-rpg", label: "Action & RPG" },
  { id: "open-world", label: "Open World" },
  { id: "horror-survival", label: "Horor & Survival" },
  { id: "racing-sports", label: "Balap & Olahraga" },
  { id: "indie-coop", label: "Indie & Co-op" },
];

export function getSteamHeroUrl(appId: number): string {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_hero.jpg`;
}

export function getSteamPosterUrl(appId: number): string {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/library_600x900.jpg`;
}

export function getSteamHeaderUrl(appId: number): string {
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
}

function makeCurated(
  app_id: number,
  name: string,
  category: Exclude<VvipGenreCategory, "all">,
  tagline: string
): CuratedVvipGame {
  return {
    app_id,
    name,
    category,
    tagline,
    image: getSteamHeaderUrl(app_id),
    is_unlocked: true,
    is_installed: false,
  };
}

export const CURATED_POPULAR_AAA: CuratedVvipGame[] = [
  makeCurated(
    1245620,
    "ELDEN RING",
    "action-rpg",
    "Action RPG fantasi epik karya FromSoftware & George R.R. Martin."
  ),
  makeCurated(
    1091500,
    "Cyberpunk 2077",
    "open-world",
    "Petualangan sci-fi open world penuh aksi di masa depan Night City."
  ),
  makeCurated(
    1174180,
    "Red Dead Redemption 2",
    "open-world",
    "Kisah outlaw sinematik terbaik di era akhir Wild West."
  ),
  makeCurated(
    2358720,
    "Black Myth: Wukong",
    "action-rpg",
    "Action RPG mitologi Tiongkok dengan pertarungan bos memukau."
  ),
  makeCurated(
    1593500,
    "God of War",
    "action-rpg",
    "Perjalanan emosional Kratos dan Atreus melintasi dunia Nordik."
  ),
  makeCurated(
    2322010,
    "God of War Ragnarök",
    "action-rpg",
    "Klimaks epik kisah Nordik menjelang pertempuran akhir Fimbulwinter."
  ),
  makeCurated(
    1817070,
    "Marvel's Spider-Man Remastered",
    "open-world",
    "Berayun bebas melintasi New York sebagai Peter Parker."
  ),
  makeCurated(
    2215430,
    "Ghost of Tsushima DIRECTOR'S CUT",
    "open-world",
    "Kisah samurai Jin Sakai membebaskan Pulau Tsushima dari penjajah."
  ),
  makeCurated(
    1086940,
    "Baldur's Gate 3",
    "action-rpg",
    "RPG klasik generasi baru dengan kebebasan cerita tak terbatas."
  ),
  makeCurated(
    2050650,
    "Resident Evil 4",
    "horror-survival",
    "Remake survival horror legendaris dengan tempo aksi menegangkan."
  ),
  makeCurated(
    292030,
    "The Witcher 3: Wild Hunt",
    "open-world",
    "Petualangan pemburu monster Geralt of Rivia yang ikonik."
  ),
  makeCurated(
    1888930,
    "The Last of Us™ Part I",
    "horror-survival",
    "Kisah bertahan hidup Joel dan Ellie dengan visual modern."
  ),
  makeCurated(
    814380,
    "Sekiro™: Shadows Die Twice",
    "action-rpg",
    "Aksi shinobi presisi tinggi dengan duel pedang penuh adrenalin."
  ),
  makeCurated(
    1462040,
    "FINAL FANTASY VII REMAKE INTERGRADE",
    "action-rpg",
    "Kembalinya petualangan Cloud Strife di Midgar dengan visual modern."
  ),
  makeCurated(
    2420110,
    "Horizon Forbidden West™ Complete Edition",
    "open-world",
    "Jelajahi wilayah barat terlarang penuh mesin raksasa bersama Aloy."
  ),
  makeCurated(
    1623730,
    "Palworld",
    "indie-coop",
    "Survival crafting seru bersama ratusan makhluk unik dan co-op."
  ),
];

export const CURATED_NEW_MUST_PLAY: CuratedVvipGame[] = [
  makeCurated(
    2246340,
    "Monster Hunter Wilds",
    "action-rpg",
    "Perburuan monster generasi terbaru di ekosistem dinamis yang luas."
  ),
  makeCurated(
    2124490,
    "SILENT HILL 2",
    "horror-survival",
    "Remake horor psikologis ikonik di kota berkabut Silent Hill."
  ),
  makeCurated(
    1771300,
    "Kingdom Come: Deliverance II",
    "open-world",
    "RPG abad pertengahan realistis dengan dunia Bohemia yang hidup."
  ),
  makeCurated(
    2515020,
    "FINAL FANTASY XVI",
    "action-rpg",
    "Fantasi gelap epik dengan pertarungan Eikon berskala kolosal."
  ),
  makeCurated(
    2054970,
    "Dragon's Dogma 2",
    "open-world",
    "Petualangan fantasi open world dengan sistem companion Pawn cerdas."
  ),
  makeCurated(
    1551360,
    "Forza Horizon 5",
    "racing-sports",
    "Festival balap open world penuh warna di lanskap Meksiko."
  ),
  makeCurated(
    1659420,
    "UNCHARTED™: Legacy of Thieves Collection",
    "open-world",
    "Aksi perburuan harta karun sinematik di seluruh penjuru dunia."
  ),
  makeCurated(
    1222140,
    "Detroit: Become Human",
    "open-world",
    "Drama interaktif sci-fi di mana setiap pilihan menentukan nasib."
  ),
  makeCurated(
    1144200,
    "Ready or Not",
    "horror-survival",
    "Simulasi taktis SWAT intens untuk solo maupun tim co-op."
  ),
  makeCurated(
    1966720,
    "Lethal Company",
    "indie-coop",
    "Horor co-op kocak dan mencekam bersama teman-teman."
  ),
  makeCurated(
    1145360,
    "Hades",
    "indie-coop",
    "Roguelike aksi cepat dengan seni visual dan cerita luar biasa."
  ),
  makeCurated(
    2379780,
    "Balatro",
    "indie-coop",
    "Roguelike deckbuilder poker adiktif dengan kombinasi tak terbatas."
  ),
];

const CURATED_EXTRAS: CuratedVvipGame[] = [
  makeCurated(
    271590,
    "Grand Theft Auto V",
    "open-world",
    "Aksi dunia terbuka paling legendaris di kota Los Santos."
  ),
  makeCurated(
    1238810,
    "Battlefield™ V",
    "horror-survival",
    "Pertempuran skala besar Perang Dunia II dengan grafis sinematik."
  ),
  makeCurated(
    582010,
    "Monster Hunter: World",
    "action-rpg",
    "Berburu monster raksasa sendiri atau bersama party hingga 4 pemain."
  ),
  makeCurated(
    374320,
    "DARK SOULS™ III",
    "action-rpg",
    "Penutup trilogi fantasi gelap penuh tantangan dan bos ikonik."
  ),
  makeCurated(
    1151640,
    "Horizon Zero Dawn™ Complete Edition",
    "open-world",
    "Awal kisah Aloy mengungkap misteri dunia yang dikuasai mesin."
  ),
  makeCurated(
    105600,
    "Terraria",
    "indie-coop",
    "Sandbox petualangan 2D penuh eksplorasi, bos, dan kreasi."
  ),
  makeCurated(
    413150,
    "Stardew Valley",
    "indie-coop",
    "Simulasi pertanian santai dan hangat untuk solo maupun multiplayer."
  ),
  makeCurated(
    892970,
    "Valheim",
    "indie-coop",
    "Survival eksplorasi Viking brutal yang seru dimainkan bersama teman."
  ),
  makeCurated(
    552520,
    "Far Cry® 5",
    "open-world",
    "Aksi open world penuh ledakan di pedalaman Hope County."
  ),
  makeCurated(
    1196590,
    "Resident Evil Village",
    "horror-survival",
    "Horor bertahan hidup di desa terpencil penuh misteri gothic."
  ),
  makeCurated(
    1426210,
    "It Takes Two",
    "indie-coop",
    "Petualangan co-op dua pemain penuh kreativitas dan cerita hangat."
  ),
  makeCurated(
    1172620,
    "Sea of Thieves",
    "indie-coop",
    "Berlayar sebagai bajak laut mencari harta karun bersama kru."
  ),
  makeCurated(
    1850570,
    "DEATH STRANDING DIRECTOR'S CUT",
    "open-world",
    "Mahakarya sci-fi sinematik garapan Hideo Kojima."
  ),
  makeCurated(
    1293830,
    "Forza Horizon 4",
    "racing-sports",
    "Balapan musiman dinamis melintasi pedesaan Britania Raya."
  ),
  makeCurated(
    2195250,
    "EA SPORTS FC™ 24",
    "racing-sports",
    "Pengalaman sepak bola modern dengan lisensi klub & liga dunia."
  ),
  makeCurated(
    1817190,
    "Marvel's Spider-Man: Miles Morales",
    "open-world",
    "Aksi Spider-Man baru dengan kekuatan bio-elektrik di musim dingin."
  ),
];

export const CURATED_FULL_CATALOG: CuratedVvipGame[] = (() => {
  const seen = new Set<number>();
  const out: CuratedVvipGame[] = [];
  for (const item of [
    ...CURATED_POPULAR_AAA,
    ...CURATED_NEW_MUST_PLAY,
    ...CURATED_EXTRAS,
  ]) {
    if (!seen.has(item.app_id)) {
      seen.add(item.app_id);
      out.push(item);
    }
  }
  return out;
})();

const CURATED_BY_ID = new Map<number, CuratedVvipGame>(
  CURATED_FULL_CATALOG.map((g) => [g.app_id, g])
);

export function getCuratedMeta(appId: number): CuratedVvipGame | undefined {
  return CURATED_BY_ID.get(appId);
}
