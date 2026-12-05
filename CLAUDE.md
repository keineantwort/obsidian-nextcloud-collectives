@AGENTS.md

Implement-Profil: code

Manual acceptance: in the PR deployment (see AGENTS.md, section "Manual acceptance")

## Graphify

project_path: /graphs/nextcloud-collectives

Pass this `project_path` with every Graphify query (`graph_stats`, `query_graph`, `get_neighbors`, ...). Without it the server answers from its default graph, which belongs to a different project. The graph reflects the commit of its last build, not the current branch: check hits against the file before changing it.
