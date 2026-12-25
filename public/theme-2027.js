const search = document.querySelector('.story-search');
const statusLine = document.querySelector('.story-status');
const stories = [...document.querySelectorAll('.post-card')];
if (search && statusLine) {
  search.hidden = !stories.length;
  function filterStories() {
    const term = search.value.trim().toLocaleLowerCase();
    let count = 0;
    for (const story of stories) {
      story.hidden = !story.textContent.toLocaleLowerCase().includes(term);
      if (!story.hidden) count++;
    }
    statusLine.textContent = !stories.length ? 'No stories published yet.'
      : !term ? '' : !count ? 'No matches. Try a different search.'
      : count === 1 ? '1 story' : count + ' stories';
  }
  search.addEventListener('input', filterStories);
  filterStories();
}
