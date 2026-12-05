// The standalone personal-tool lesson has no synthetic workbench controller.
// Keep its voluntary explanation draft in the usual course-local namespace.
const note=document.getElementById('mastery-note');
if(note?.dataset.lessonId){
  const key=`rl-lab:v1:note:${note.dataset.lessonId}`;
  const status=document.getElementById('mastery-note-status');
  const setStatus=text=>{if(status)status.textContent=text;};
  try { note.value=(localStorage.getItem(key)??'').slice(0,2000);setStatus('Explanation draft is stored locally when edited.'); }
  catch {setStatus('Browser storage is unavailable. Your explanation remains in this tab only.');}
  note.addEventListener('input',()=>{try{localStorage.setItem(key,note.value);setStatus('Explanation saved locally.');}
    catch{setStatus('Could not save to browser storage. Your explanation remains in this tab only.');}});
}
