(() => {
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const cfg=window.APP_SETTINGS||{};
$('#gateImage').src=cfg.loadingImage||'media/loading-cover.svg';
$('.hero-img').src=cfg.heroImage||'media/hero-cover.svg';
let platform='tiktok',format='mp4',history=JSON.parse(localStorage.getItem('byannz-history')||'[]');
const follow=$('#followConfirm'),unlock=$('#unlockBtn');
follow.addEventListener('change',()=>unlock.disabled=!follow.checked);
unlock.addEventListener('click',()=>{if(follow.checked){$('#gate').classList.add('hidden');$('#app').classList.remove('hidden')}});
$$('.platform').forEach(b=>b.addEventListener('click',()=>{$$('.platform').forEach(x=>x.classList.toggle('active',x===b));platform=b.dataset.platform;$('#urlInput').placeholder=`Tempel link ${platform} di sini...`}));
$$('.format').forEach(b=>b.addEventListener('click',()=>{$$('.format').forEach(x=>x.classList.toggle('active',x===b));format=b.dataset.format}));
$('#pasteBtn').addEventListener('click',async()=>{try{$('#urlInput').value=await navigator.clipboard.readText()}catch{$('#urlInput').focus();$('#result').classList.remove('hidden');$('#result').textContent='Clipboard tidak bisa diakses. Tempel link secara manual.'}});
$('#downloadForm').addEventListener('submit',async e=>{
 e.preventDefault(); const url=$('#urlInput').value.trim(),btn=$('#processBtn'),out=$('#result');
 if(!url)return;btn.disabled=true;btn.innerHTML='Memproses…';out.classList.remove('hidden');out.textContent='Menghubungi server…';
 try{
   const res=await fetch((cfg.apiServer||'')+'/api/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({platform,format,url})});
   const data=await res.json(); if(!res.ok)throw new Error(data.error||'Permintaan gagal.');
   out.textContent=data.message||'Tautan berhasil diproses.';
   if(data.downloadUrl){const a=document.createElement('a');a.href=data.downloadUrl;a.target='_blank';a.rel='noopener';a.download='';a.textContent='Unduh file';out.appendChild(document.createElement('br'));out.appendChild(a)}
   addHistory({platform,format,url,time:new Date().toLocaleString('id-ID')});
 }catch(err){out.textContent=`Belum bisa diproses: ${err.message}. Pastikan backend sudah berjalan dan endpoint API di server sudah dikonfigurasi.`}
 finally{btn.disabled=false;btn.innerHTML='Proses tautan <span>→</span>'}
});
function addHistory(item){history.unshift(item);history=history.slice(0,8);localStorage.setItem('byannz-history',JSON.stringify(history));renderHistory()}
function renderHistory(){const box=$('#historyList');if(!history.length){box.className='history-empty';box.innerHTML='<span class="empty-icon">↻</span><b>Belum ada aktivitas</b><small>Link yang diproses akan tampil di sini pada perangkat ini.</small>';return}box.className='';box.innerHTML='';history.forEach(h=>{const row=document.createElement('div');row.className='history-item';const icon=h.platform==='youtube'?'▶':h.platform==='instagram'?'◎':'♪';row.innerHTML=`<div class="history-thumb">${icon}</div><div class="history-text"><b></b><small>${h.platform} · ${h.format.toUpperCase()} · ${h.time}</small></div><a target="_blank" rel="noopener">Buka ↗</a>`;row.querySelector('b').textContent=h.url;row.querySelector('a').href=h.url;box.appendChild(row)})}
renderHistory();$('#clearHistory').addEventListener('click',()=>{history=[];localStorage.removeItem('byannz-history');renderHistory()});
$$('.nav-item').forEach(b=>b.addEventListener('click',()=>{const tab=b.dataset.tab;$$('.nav-item').forEach(x=>x.classList.toggle('selected',x===b));$('#accountPanel').classList.toggle('hidden',tab!=='account');$('#creditsPanel').classList.toggle('hidden',tab!=='credits');$('.hero').classList.toggle('hidden',tab!=='features');$('.downloader').classList.toggle('hidden',tab!=='features');$('.recent').classList.toggle('hidden',tab!=='features');if(tab==='features'){$('#accountPanel').classList.add('hidden');$('#creditsPanel').classList.add('hidden')}}));
$('#reopenGate').addEventListener('click',()=>{$('#gate').classList.remove('hidden');$('#app').classList.add('hidden')});
})();