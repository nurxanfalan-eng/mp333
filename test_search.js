const api = require('youtube-search-api');
api.GetListByKeyword('Dua Lipa', false, 3).then(r => {
  console.log(JSON.stringify(r.items?.slice(0,2)));
}).catch(e => {
  console.error('Error:', e.message);
});
