// Independently specified, tiny deterministic transition oracles from
// Gymnasium's published 4x4 FrozenLake and Taxi maps. Do not import learner
// source or reproduce any hidden training state from the course.
export const frozenMap=['SFFF','FHFH','FFFH','HFFG'];
export const lakeDirect=[1,1,2,1,2,2];
export function lakeStep(state,action,map=frozenMap){
 const height=map.length,width=map[0].length;
 let y=Math.floor(state/width),x=state%width;
 if(action===0)x=Math.max(0,x-1);
 else if(action===1)y=Math.min(height-1,y+1);
 else if(action===2)x=Math.min(width-1,x+1);
 else if(action===3)y=Math.max(0,y-1);
 else throw new Error('Unknown action');
 const tile=map[y][x];
 return {next:y*width+x,reward:Number(tile==='G'),terminal:tile==='G'||tile==='H'};
}
export function lakeEpisode(actions,limit=100){
 const rows=[];let state=0;
 for(const [i,action] of actions.slice(0,limit).entries()){
  const transition=lakeStep(state,action);
  const row={state,action,...transition,cutoff:i+1===limit};rows.push(row);state=row.next;
  if(row.terminal||row.cutoff)break;
 }
 return rows;
}
export const taxiMap=['|R: | : :G|','| : | : : |','| : : : : |','| | : | : |','|Y| : |B: |'];
const taxiLocations=[[0,0],[0,4],[4,0],[4,3]];
export const taxiGoal=[0,3,0,0,4,1,1,1,1,5];
export function taxiDecode(n){
 const destination=n%4;n=Math.floor(n/4);
 const passenger=n%5;n=Math.floor(n/5);
 const col=n%5,row=Math.floor(n/5);
 return [row,col,passenger,destination];
}
export const taxiEncode=([row,col,passenger,destination])=>((row*5+col)*5+passenger)*4+destination;
export function taxiStep(state,action){
 let [row,col,passenger,destination]=taxiDecode(state),reward=-1,terminal=false;
 const at=taxiLocations.findIndex(([r,c])=>r===row&&c===col);
 if(action===0)row=Math.min(4,row+1);
 else if(action===1)row=Math.max(0,row-1);
 else if(action===2){if(col<4&&taxiMap[row][2*col+2]===':')col++;}
 else if(action===3){if(col>0&&taxiMap[row][2*col]===':')col--;}
 else if(action===4){if(passenger!==4&&at===passenger)passenger=4;else reward=-10;}
 else if(action===5){
  if(passenger===4&&at===destination){passenger=destination;reward=20;terminal=true;}
  else if(passenger===4&&at>=0)passenger=at;
  else reward=-10;
 }else throw new Error('Unknown action');
 return {next:taxiEncode([row,col,passenger,destination]),reward,terminal};
}
export function taxiEpisode(actions,limit=200,state=128){
 const rows=[];
 for(const [i,action] of actions.slice(0,limit).entries()){
  const transition=taxiStep(state,action);
  const row={state,action,...transition,cutoff:i+1===limit};rows.push(row);state=row.next;
  if(row.terminal||row.cutoff)break;
 }
 return rows;
}
