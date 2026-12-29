# doctors-editor

A phone-first page (Arabic, right to left) for editing a list of doctors that is kept as a CSV file in a separate private repository.

This repository holds only the page. The list is read and saved through the GitHub API with a key, in one of two ways:

- **Open to everyone:** the key is the Actions secret `DOCTORS_KEY`. Publishing writes it into the live `key.js`, so anyone who opens the page can edit the list.
- **By link:** without that secret, the key is given to the editor in a link (`…/#k=KEY`), and the page shows nothing to others.

The key is a [fine-grained personal access token](https://github.com/settings/personal-access-tokens) limited to the private repository, with **Contents: read and write**. Delete the token to close access.

- `roster.js`: CSV, three-way merge
- `app.js`: the page
- `node --test`: tests
