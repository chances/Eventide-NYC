/**
 * GTA III LOD naming: the low-detail counterpart of a high-detail model replaces
 * its first three characters with "LOD", keeping the rest of the name.
 *
 *   hill_tunnel2      -> LODl_tunnel2   (LANDne.ipl 2614 / 2615)
 *   newtreepatch_sub  -> LODtreepatch_sub
 *   round_bit         -> LODnd_bit
 *   wchospital        -> LODospital
 *
 * Checked against vanilla data/maps: 710 of 916 placed LOD names follow this rule.
 * Other LODs (e.g. lodcom039, lod_kbroads*) use different names and are not linked.
 */
export function lodCounterpartName(name: string): string | null {
  const lower = name.toLowerCase();
  if (lower.startsWith("lod") || lower.length <= 3) return null;
  return `lod${lower.slice(3)}`;
}
