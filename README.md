# doctors-editor

A phone-first page (Arabic, right to left) for editing a list of doctors that is kept as a CSV file in a separate private repository.

This repository holds only the page. The list is read and saved through the GitHub API with a key that is given to the editor in a link (`…/#k=KEY`). Without a key the page shows nothing.

The key is a [fine-grained personal access token](https://github.com/settings/personal-access-tokens) limited to the private repository, with **Contents: read and write**. Delete the token to close access.

- `roster.js`: CSV, three-way merge
- `app.js`: the page
- `node --test`: tests
