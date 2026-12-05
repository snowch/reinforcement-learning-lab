// The standalone personal-tool lesson has no synthetic workbench controller.
// Keep its voluntary explanation draft in the usual course-local namespace.
const note=document.getElementById('mastery-note');
if(note?.dataset.lessonId){
  const key=`rl-lab:v1:note:${note.dataset.lessonId}`;
  try { note.value=(localStorage.getItem(key)??'').slice(0,2000); } catch {}
  note.addEventListener('input',()=>{try{localStorage.setItem(key,note.value);}catch{}});
}
