# CladoVision user guide

This guide describes the interface that exists in the current repository. It does not promise a public deployment or browser behavior that has not been verified.

For the project mission and scientific boundaries, see [the project overview](overview.md). For source and architecture details, see [the documentation index](README.md).

## 1. Getting started

CladoVision is a static, browser-based application for exploring:

- **Taxonomy:** source classifications, taxonomic names, ranks, accepted names, synonyms, and placements.
- **Phylogeny:** a hypothesis about evolutionary relationships, including terminal organisms and ancestral nodes.

Taxonomy and phylogeny are independent views. A name or a candidate correspondence does not by itself establish that a classification and a phylogenetic node represent exactly the same taxon.

### Opening the application

The repository includes [run_server.py](../run_server.py), a small local Python HTTP server that serves the repository root on port `8000`. The repository also has static HTML and ES-module entry points. No public deployment URL or reliable clean-clone setup is established in the repository documentation. Use the local server path when working from a prepared checkout that contains the required `data/` packages.

From the repository root, a verified local-server entry is:

```sh
python3 run_server.py
```

Then open `http://localhost:8000` in a browser if the server starts successfully. The server is not a scientific or data backend; it only serves local files.

The initial view is **Taxonomy** using **CoL Base 26.10**. The available phylogeny choice is **Working 314 animals**.

### Loading and network dependencies

Loading a taxonomy view uses local component, search, detail, image-association, representative, and withdrawal files. Switching to the phylogeny view loads the Working 314 hypothesis, taxon records, correspondence evidence, temporal data, and full-tree context.

The page:

- loads D3 from `https://d3js.org/d3.v7.min.js`;
- may retrieve Working 314 images from `images.phylopic.org`; and
- may use local SVG assets for available taxonomy and legacy materials.

The application should not be assumed to work fully offline. A failed network or data request can prevent part of a view from loading. Browser behavior, transfer time, memory use, and subpath deployment have not all been verified in a live browser.

## 2. Understanding the interface

The main interface is organized around:

- a central graph area;
- a left control sidebar;
- a right selected-item detail panel;
- dataset and view selectors;
- and tabs for ordinary and configuration controls.

### Dataset and view selection

In **Dataset**, use:

- **Taxonomy dataset:** `CoL Base 26.10`
- **Phylogeny dataset:** `Working 314 animals`

Use the **Taxonomy** and **Phylogeny** buttons to change the active independent view. The active button shows `aria-pressed="true"` in the implementation.

The `dataset-selector` select and several older dataset choices are retained internally or in the interface source, but the current release selector exposes only CoL Base taxonomy and Working 314 phylogeny. Do not interpret hidden or legacy choices as fully supported user datasets.

### Sidebar tabs

The sidebar has:

- **General:** visible viewing, tree, interaction, and appearance controls.
- **Configuration:** settings import/export and advanced or developer-oriented controls.

The sidebar can be resized with the **Resize sidebar** separator.

### Detail panel

Selecting a node or taxonomy item opens [the selected-item detail panel](../index.html). Terminal and internal nodes can show different sections. In taxonomy mode, placement details, names, status, source context, and image associations may appear. In Working 314 phylogeny mode, terminal details and internal-node reconciliation, taxonomy candidates, temporal context, and image credits may appear.

The panel opens on **General**, which presents available names, artwork, summaries, and qualifications. **Developer** retains source records, identifiers, classification and correspondence evidence, temporal details, and image and Wikipedia diagnostics. The selected tab stays active while selecting other nodes; closing the panel or switching datasets resets it to General.

Use **Close** to clear the selected animal detail.

## 3. Exploring the taxonomy

The taxonomy mode starts with the progressive CoL Base browser.

### Browse components

When taxonomy is active, **CoL Base component** appears in the Dataset section.

- Use **Search 390 components** to filter the component list.
- Select a component in the component list to open it.
- Expand displayed nodes to load branches.
- Click or activate a placement to open its details.

Components are data partitions, not necessarily complete taxonomic categories or biological lineages. A component may be detached from a parent because the package's source data or the current ingestion process could not resolve that parent.

### Search names

Use the component search control to filter components. The typeahead behavior loads the retained CoL name index on the first search and submits matching name usages to the component resolver.

The current name search is a local substring scan with a limit of 200 results. It is not a remote name authority. An exact or expected scientific name may not appear in the first 200 matches, or a missing result may reflect incomplete package coverage.

Search results can distinguish:

- **Accepted** placement;
- **Synonym** search, with an accepted destination when retained;
- **Ambiguous** or unresolved matches;
- **Detail-only** results; and
- **Provisional** records.

A synonym search retains the searched name and source status, while navigation targets the accepted placement where such a destination is available. The synonym is not silently displayed as a separate accepted branch.

### Read taxonomic details

A placement detail can include:

- scientific name and common name when available;
- rank;
- source status;
- source-record identifiers;
- accepted or synonym context;
- the placement's hierarchy path; and
- associated source usage and provenance fields.

A taxonomic rank comes from a source record. It is not inferred from the length or spelling of a name.

### Taxonomy images

Higher-rank taxonomy nodes may show representative descendant images. A representative label in the interface makes clear that the image is of a descendant animal, not a portrait or scientific reconstruction of the higher-rank ancestor.

Taxon details may show:

- direct image association;
- representative images;
- attribution wording;
- license wording;
- a link to the artwork;
- and buttons for image credits and usage rights.

These associations are separate from taxonomic placement. An available image does not establish taxonomic identity or specimen coverage.

### Known limitation

The current CoL package is incomplete in a known, source-coverage sense. The TSV ingestion route has a parser defect that drops source rows and affects component boundaries. Missing branches or detached components should not be interpreted as deliberate scientific boundaries.

## 4. Exploring the phylogeny

The **Working 314** dataset is a bounded local-working tetrapod phylogeny containing 314 selected terminals. It is not a complete tetrapod tree or a global biodiversity phylogeny.

### Navigate the tree

Use normal graph interaction:

- **Drag Node:** click and drag a node to reposition it.
- **Cmd/Ctrl-Click:** expand one level.
- **Shift-Click:** collapse descendants or expand an entire subtree.
- **Alt-Click (Expanded):** collapse a node.
- **Alt-Click (Collapsed):** show a random sample.
- **Alt-Click (Root):** collapse the entire tree.

Use **Collapse Entire Tree** to reduce the view to the root or its retained structure. Use **Max Sampled Species** to set the sampling target between 1 and 50.

Some node interactions depend on the graph's expanded/collapsed state. The exact behavior may differ for terminal and internal nodes.
Holding a modifier shows its tree command at the bottom right. Expanding a large taxonomy subtree with Shift can require loading many nodes.

#### Manual layout and root-path alignment

- Drag a node to move it. Release it to preserve the dragged coordinate while returning it to normal force behavior.
- Select a node and use **Lock selected node** to keep its X and Y coordinates fixed. Use **Unlock selected node** to release it.
- Choose **Horizontal** or **Vertical** under **Root path alignment**, then use **Align root path** for the currently selected node.
- Locked nodes are kept fixed by alignment. If temporal-distance or time-locked-X layout is active, manual locking and root-path alignment communicate that hard temporal constraints take precedence.
- Manual positions are kept separately for taxonomy and phylogeny datasets. Original and pruned Working314 layouts do not share records.
- **Initial placement jitter** in Force Layout & Spacing controls spawn jitter. Set it to `0%` for the least initial positional noise; collision avoidance and force settling remain active.

### Select nodes

Select a terminal or internal node to open the detail panel.

Terminal details can include:

- candidate common and scientific names;
- Working 314 taxon and candidate identifiers;
- identity status;
- the terminal's phylogenetic path;
- provider or source classifications;
- image assertions and preferred-image controls;
- and candidate source-to-phylogeny relationships.

Internal-node details can include:

- reconciliation with the full-tree node;
- direct source paths;
- sampled-MRCA relationships;
- descendant counts;
- candidate taxonomy evidence;
- temporal context;
- and alternative provider classifications if present.

An exact descendant-set match only covers the Working 314 sample. It is not proof of complete biological membership or crown identity.

### Force-directed view

The default graph is force-directed. Ordinary controls include:

- **Repulsion (Charge)**
- **Leaf Repulsion (Charge)**
- **Link Strength**
- **Root Link Strength**
- **Age Link Strength**
- **Lock Root Position**
- **Wind Direction**
- **Wind Strength**
- **Friction (Velocity Decay)**
- **Cooling (Alpha Decay)**

These controls change layout forces. They do not rewrite the phylogenetic topology or parent-child relationships.

Use **Reset View** to reset the visualization view. It does not change scientific data.

### Temporal controls

In the Configuration area, the interface exposes:

- **Temporal-distance layout**
- **Time-locked X positioning**
- **Temporal interpretation**
- **Pixels per temporal unit**
- **Missing temporal data policy**

The temporal interpretation options are:

- `TimeTree adjusted age difference`
- `Source-reported / stored age difference`
- `Conditional position difference`
- `Stored node.age_ma difference (complete idealized ages in Ma)`

These values remain separate interpretations. The missing-data option `Preserve topology` keeps unresolved edges unconstrained rather than replacing missing values with zero or a fabricated estimate.

Some temporal behavior is implemented in code but has not been fully review-gated. Do not treat an on-screen position as an independently published geological age.

### Reduced tree and labels

In the Controls subsection, **Reduced Tree View** compresses safe unary chains while retaining original paths in details. It is a display projection, not a change to the underlying tree.

Other visible controls include:

- **Show Node Dates**
- **Show Taxonomy Labels**
- **Node Date Font Size**
- **Show Species Establishment Dates**
- **Show Ancestral Labels**

Species establishment-date data is not complete; the interface explicitly says source data is pending.

## 5. Understanding scientific information

### Names versus concepts

A scientific name is a source usage. A taxonomic concept represents a source's biological grouping and may include ranks, names, accepted targets, and a classification path.

Names may be accepted, synonymic, ambiguous, provisional, or unresolved. The interface may preserve a searched synonym while navigating to an accepted placement.

### Provider disagreements

Provider classifications are retained separately. One provider may assign a different rank, parent, or accepted name than another. These differences are not silently reconciled.

### Hypotheses and classifications

A phylogenetic hypothesis is not a substitute taxonomy. A taxonomic parent and a phylogenetic internal node answer different kinds of questions.

### Correspondence states

Where shown, correspondence information may use labels such as:

- **provisional**;
- **candidate**;
- **unreviewed**;
- **ambiguous** or unresolved;
- **rejected** or unsupported by evidence; and
- accepted review status, if an accepted record exists.

The current Working 314 correspondence evidence is retained as candidate evidence. No accepted full concept-to-node chain is established by the retained package.

### Dates and divergence values

Do not interpret every displayed temporal value as:

- geological age;
- an independently published estimate;
- a source estimate for the exact node;
- or a distance with verified units.

The dataset distinguishes source-backed fields, adjusted ages, conditional positions, derived distances, and normalized values. Missing values are not zeros, and an inferred or synthesized value is not an independent publication.

## 6. Images, attribution, and rights

### Where images come from

Taxonomy images are associated with the CoL browser package and local SVG assets. Working 314 details can resolve both retained local inventory and remote artwork assertions.

The Working 314 image path may hotlink `images.phylopic.org` rather than use a local file. Not every local SVG is used automatically.

### Inspecting image information

Use **Image credits and usage rights** or the image's rights button when available. The rights dialog separates:

- **Creator/artist**;
- **Uploader/contributor**;
- artwork and artist links;
- attribution wording;
- license name and abbreviation;
- license conditions;
- and source taxonomy or node information.

The uploader/contributor is not assumed to be the creator. If creator information is missing, it remains **Not supplied by source**.

### Missing and withdrawn images

A missing exact image assertion is not proof that no organism has suitable artwork. It may mean that no verified match or local asset is available.

The withdrawal registry is used in the taxonomy image lookup and representative lookup. The Working 314 phylogeny image path does not currently share that complete protection. Existing downloaded or loaded images cannot be recalled by a future withdrawal request.

Creator withdrawal contact configuration is pending in the current rights modal.

## 7. Settings and interaction reference

The General tab contains common viewing controls:

- **Max Sampled Species**
- **Collapse Entire Tree**
- **Reset View**
- appearance controls;
- silhouette and representative controls;
- hover and text appearance controls;
- grid controls;
- node-date and ancestral-label controls.

Ordinary appearance controls include:

- **Background White Level**
- **Edge Thickness**
- **Node Circle Size**
- **Graph Font Size**
- **Sidebar Font Size**
- **Silhouette Size**
- **Descendant representatives**
- **Representative image size**
- **Representative circle radius**
- **Silhouette Horizontal Offset**
- **Silhouette Vertical Offset**
- **Silhouette Grayscale**
- **Silhouette Opacity**
- **Show Grid** and grid spacing/line settings

These controls affect the rendering only; they do not change the underlying graph or data.

The Configuration tab contains developer-oriented force, spacing, temporal, import/export, and layout controls. This includes **Force Layout & Spacing (Developer)**, temporal geometry, and YAML settings management.

For configuration:

- **Export Settings as YAML** downloads the current settings.
- **Import Settings from YAML** loads a `.yaml` or `.yml` file.
- Invalid import values cancel the import rather than partially changing settings.
- Settings files are version 2.5. The legacy topology-repulsion force and its controls (Topology A/B/X and the falloff-model settings) were removed. Older files that still contain `topologyRepulsion*`, `topologyFalloffModel`, or other `topology*` force settings still import: those entries are listed as ignored, never applied, and never reinterpreted as another setting. All other settings in the file are imported normally.

Exported settings preserve the interface configuration. They do not export scientific data or accepted research relationships.

## 8. Troubleshooting

### The application does not load

- Confirm the prepared checkout contains `index.html`, `config/default-settings.yaml`, `src/`, and the required `data/` directories.
- Start a local static server; opening `index.html` directly may not provide the fetch behavior required by ES modules and gzip data.
- Check that D3 is reachable if the CDN dependency is unavailable.

These instructions describe repository behavior but are not a guarantee that every clean checkout currently has all required untracked or ignored inputs.

### No component or branch appears

The CoL browser uses a progressive package. A missing component, detached branch, or absent parent may reflect the retained source package or the known TSV parser defect. This is a project defect or coverage limitation; ordinary search changes cannot repair it.

### Search does not find a taxon

- Search names in the CoL component search control.
- Try a shorter substring.
- Remember that search returns at most 200 matches.
- An exact match after the limit may not appear.
- A taxon absent from the retained CoL package or Working 314 sample will not be returned.

Do not infer that the missing taxon is absent from nature or from every provider.

### An image is unavailable

Possible causes include:

- no exact specific-node association;
- missing local SVG;
- remote-host failure;
- license or withdrawal review;
- or a representative rather than direct asset.

The rights link may still show source metadata when preview artwork is unavailable.

### Dates look inconsistent or uncertain

Check whether the displayed value is:

- source-reported;
- adjusted;
- conditional;
- synthesized;
- or derived from a node position.

Missing temporal data may preserve topology rather than displaying a number. An empty or unavailable value is not zero.

### Taxonomy and phylogeny coverage differ

This is expected in the current independent model. The CoL taxonomy browser and Working 314 hypothesis are separate packages. Candidate correspondences remain unreviewed, and a cross-view landing may be approximate or unavailable.

## 9. Links

Related documentation:

- [Documentation index](README.md)
- [Project overview](overview.md)
- [Architecture overview](ARCHITECTURE.md)
- [Data policy](DATA_POLICY.md)
- [Project specification](PROJECT_SPEC.md)
- [Development roadmap](ROADMAP.md)
- [Architecture discovery](discovery/architecture-and-documentation-discovery.md)
- [Independent review](discovery/independent-review.md)
- [Repository and release-boundary inventory](discovery/repository-state-and-release-boundary.md)
