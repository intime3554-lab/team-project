export const teams = Object.freeze([
  ...[1,2,3,4].map(number=>({id:'dangjin-'+number,factory:'당진공장',department:'당진생산'+number+'반',number})),
  ...[1,2,3].map(number=>({id:'hwaseong-'+number,factory:'화성공장',department:'화성생산'+number+'반',number}))
].map(Object.freeze));

export const defaultTeam = teams[0];
export const findTeam = id=>teams.find(team=>team.id===id);
export const teamLabel = team=>team.factory+' 생산'+team.number+'반';
