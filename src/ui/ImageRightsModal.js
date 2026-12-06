export const PROJECT_IMAGE_STATEMENT = [
  'Open knowledge. Open discovery. Respect for creators.',
  'CladoVision is a non-commercial, ad-free educational project dedicated to making biodiversity and evolutionary relationships accessible to everyone.',
  'We believe scientific education and the creative work that helps make it possible should be widely appreciated. We credit artists, link directly to their original work, and encourage visitors to discover and support the creators.',
  'We respect the licensing information and rights statements attached to artwork, and we aim to use available work generously and transparently. We recognize that legal permission and personal endorsement are not necessarily the same thing. If a creator asks us to withdraw their work, we will take that request seriously and honor it in future CladoVision distributions.',
].join('\n\n');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function link(label, href) {
  return href
    ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`
    : '<span>Not supplied by source</span>';
}

export function imageRightsMarkup(image, { contactUrl = null } = {}) {
  const creator = image?.creator?.name || null;
  const uploader = image?.uploader?.name || null;
  const assessment = image?.rightsAssessment || {};
  const conditions = assessment.conditions?.length
    ? assessment.conditions.join(', ')
    : 'No normalized conditions supplied';
  return `
    <div class="image-rights-content">
      <div class="image-rights-preview">
        ${image?.silhouetteUrl || image?.localPath
          ? `<img src="${escapeHtml(image.silhouetteUrl || `./${image.localPath}`)}" alt="${escapeHtml(image.title || 'PhyloPic artwork')}">`
          : '<p>Preview unavailable.</p>'}
      </div>
      <h2 id="image-rights-title">${escapeHtml(image?.title || 'Untitled PhyloPic artwork')}</h2>
      <dl>
        <dt>PhyloPic image UUID</dt><dd><code>${escapeHtml(image?.imageId || 'Not supplied by source')}</code></dd>
        <dt>Creator/artist</dt><dd>${escapeHtml(creator || 'Not supplied by source')}</dd>
        <dt>Uploader/contributor</dt><dd>${escapeHtml(uploader || 'Not supplied by source')}</dd>
        <dt>Original artwork</dt><dd>${link('Open on PhyloPic', image?.phylopicUrl)}</dd>
        <dt>Artist profile</dt><dd>${link('Open creator profile', image?.creator?.profileUrl)}</dd>
        <dt>Contributor profile</dt><dd>${link('Open contributor profile', image?.uploader?.profileUrl)}</dd>
        <dt>Original SVG</dt><dd>${link('Open original SVG', image?.vectorSvgUrl || image?.sourceSvgUrl)}</dd>
        <dt>Original source asset</dt><dd>${link('Open original source asset', image?.sourceFileUrl)}</dd>
        <dt>Source attribution wording</dt><dd>${escapeHtml(image?.attribution ?? 'Not supplied by source')}</dd>
        <dt>License</dt><dd>${link(image?.license?.name || image?.sourceLicense?.title || image?.licenseUrl || 'Not supplied by source', image?.license?.deedUrl || image?.licenseUrl)}</dd>
        <dt>License abbreviation/version</dt><dd>${escapeHtml(image?.license?.abbreviation || 'Not supplied by source')} / ${escapeHtml(image?.license?.version || 'Not supplied by source')}</dd>
        <dt>License conditions</dt><dd>${escapeHtml(conditions)}</dd>
        <dt>CladoVision assessment</dt><dd>${escapeHtml(assessment.reason || 'No assessment available')} (${escapeHtml(assessment.status || 'unreviewed')})</dd>
        <dt>CladoVision modifications</dt><dd>${escapeHtml((image?.cladoVisionModifications || []).join('; ') || 'No documented modifications')}</dd>
        <dt>Retrieval/build</dt><dd>${escapeHtml(`PhyloPic build ${image?.sourceMetadata?.build ?? 'not supplied'}; retrieved ${image?.retrievedAt ?? 'not supplied'}`)}</dd>
        <dt>Source taxonomy</dt><dd>${escapeHtml((image?.specificNode?.scientificNames || []).join('; ') || image?.specificNode?.title || 'Not supplied by source')}</dd>
        <dt>SVG hash</dt><dd><code>${escapeHtml(image?.validation?.sha256 || 'Not supplied')}</code></dd>
      </dl>
      <section class="image-stewardship-statement">
        <h3>Open knowledge. Open discovery. Respect for creators.</h3>
        ${PROJECT_IMAGE_STATEMENT.split('\n\n').slice(1).map(paragraph =>
          `<p>${escapeHtml(paragraph)}</p>`
        ).join('')}
        <p>Withdrawal from future CladoVision distributions cannot recall copies users have already downloaded.</p>
        ${contactUrl
          ? `<p>${link('Request an image correction or withdrawal', contactUrl)}</p>`
          : '<p>Correction/withdrawal contact configuration is pending; no address is published.</p>'}
      </section>
    </div>
  `;
}

export class ImageRightsModal {
  constructor(documentRef = globalThis.document || null) {
    this.document = documentRef;
    this.previousFocus = null;
    this.modal = null;
  }

  open(image, options = {}) {
    if (!this.document) return false;
    this.close();
    this.previousFocus = this.document.activeElement;
    const backdrop = this.document.createElement('div');
    backdrop.className = 'image-rights-modal-backdrop';
    backdrop.innerHTML = `
      <section class="image-rights-modal" role="dialog" aria-modal="true" aria-labelledby="image-rights-title" tabindex="-1">
        <button type="button" class="image-rights-close" aria-label="Close image information">Close</button>
        ${imageRightsMarkup(image, options)}
      </section>
    `;
    this.document.body.appendChild(backdrop);
    this.modal = backdrop;
    const close = backdrop.querySelector('.image-rights-close');
    close.addEventListener('click', () => this.close());
    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) this.close();
    });
    backdrop.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.close();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...backdrop.querySelectorAll(
        'button, a[href], [tabindex]:not([tabindex="-1"])'
      )];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && this.document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey &&
          this.document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
    close.focus();
    return true;
  }

  close() {
    this.modal?.remove();
    this.modal = null;
    this.previousFocus?.focus?.();
    this.previousFocus = null;
  }
}

