# Adaptacabos — App Web de Auditoria Visual & Coletor de Estoque (v2)

Aplicação web estática (GitHub Pages) conectada ao Supabase para auditar os **1.587 produtos ativos** do catálogo (PC e celular), funcionar como **coletor de código de barras na loja física** e gerar os lotes finais de inativação para **Cplus4 (SQL Firebird)** e **Bling ERP (CSV)**.

## Novidades da v2

1. **📡 Modo Coletor de Dados (`Coletor` / `Bipar EAN`):**
   - Leitura contínua otimizada para códigos 1D da loja (`EAN-13`, `UPC-A`, `ITF-14`, `EAN-8`, `Code 128`, `Code 39` e `QR Code`), com suporte nativo ao decodificador de hardware do Android/Chrome.
   - **Bipe Automático (TEM ESTOQUE):** ao apontar para a embalagem na prateleira, bipa som + vibração, grava `TEM_ESTOQUE` em tempo real no Supabase e já fica pronto para o próximo item (com trava anti-duplicidade de 3,5s e botão Desfazer).
   - **Modo Conferência:** desligando o toggle, cada bipe pausa a câmera e mostra o produto completo para anotar observações ou escolher entre `TEM ESTOQUE`, `REVISAR` ou `INATIVAR`.
   - **Lanterna / Flash** integrada para prateleiras escuras + campo para leitor Bluetooth/USB.
   - **Log de Não Encontrados:** qualquer EAN físico bipado que não esteja nos 1.587 ativos fica salvo e pode ser exportado em CSV.

2. **🏷️ Crachá Visual de Identificação nos Itens Sem Foto (738 produtos):**
   - No lugar de um quadro vazio, exibe uma etiqueta de alto contraste com **SKU**, **EAN** estilizado, **CODPROD (Cplus4)**, **Marca/Fabricante** e **Fornecedor** (todos os códigos copiáveis com 1 toque).

## Como publicar no GitHub Pages

1. Crie um repositório no GitHub (ex.: `auditoria-visual-adaptacabos`).
2. Envie os 4 arquivos (`index.html`, `styles.css`, `app.js`, `config.js`) para a branch `main`.
3. Ative **Settings → Pages → Branch: `main` / `(root)` → Save**.
4. Acesse pelo celular em HTTPS (`https://adaptacabos.github.io/auditoria-visual-adaptacabos/`), clique no ícone ⚙️ e cole a **Project URL** e a chave pública **`anon` / `publishable`** do projeto `adaptacabos-auditoria`.
