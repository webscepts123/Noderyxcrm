const controls = document.querySelector('#pro-controls');
const dialog = document.createElement('dialog');
const openButton = document.querySelector('#customize-pro');
if (openButton && controls) {
  dialog.id = 'pro-dialog';
  dialog.setAttribute('aria-label', 'Customize 2027 Pro');
  dialog.append(...controls.children);
  controls.replaceWith(dialog);
  const form = dialog.querySelector('form');
  const { homePageId, palette, grid } = form.elements;
  const editor = dialog.querySelector('#pro-editor');
  function preview() {
    dialog.querySelector('.pro-sample').dataset.palette = palette.value;
    dialog.querySelector('.pro-columns').lastElementChild.hidden = grid.value === 'two';
    editor.href = homePageId.value ? '/nodecms/posts/' + encodeURIComponent(homePageId.value) + '/edit' : '/nodecms/posts/new';
    editor.textContent = homePageId.value ? 'Edit page in builder' : 'Create a page';
  }
  openButton.addEventListener('click', () => {
    for (const select of form.querySelectorAll('select')) {
      select.value = select.dataset.current;
      if (select.selectedIndex < 0) select.selectedIndex = 0;
    }
    preview();
    dialog.showModal();
  });
  form.addEventListener('change', preview);
  dialog.querySelector('#close-pro').addEventListener('click', () => dialog.close());
}
