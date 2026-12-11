const SEASON_UPDATE_USER_ID = "9d481c04-49b3-48de-8559-3e11185338bc";

export function canOpenSeasonUpdate(userId: string, approval: string | undefined) {
  return userId === SEASON_UPDATE_USER_ID && approval === "approved";
}
