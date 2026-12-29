export const walks = [
  { path: "/walks/willow", name: "Willow bend", km: 2.4, minutes: 45,
    description: "Follow the boardwalk through the reeds and return along the river.",
    heights: [14, 16, 20, 22, 18, 19, 17, 15, 15, 18, 16, 14] },
  { path: "/walks/juniper", name: "Juniper ridge", km: 6.8, minutes: 130,
    description: "The path climbs through open woodland to a stone lookout above the lake.",
    heights: [48, 56, 68, 61, 69, 84, 106, 112, 99, 123, 130, 152, 159, 146, 137, 143, 111, 95, 98, 68, 58, 48] },
];

export const summary = (walk: typeof walks[number]) =>
  `${walk.km} km · ${walk.minutes} min · high point ${Math.max(...walk.heights)} m`;
