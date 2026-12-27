# Ubuntu 24.04+ restringe los user namespaces sin privilegios: este perfil los permite
# a la app para que el sandbox de Chromium siga activo.
abi <abi/4.0>,
include <tunables/global>

profile "${executable}" "/opt/${sanitizedProductName}/${executable}" flags=(unconfined) {
  userns,

  include if exists <local/${executable}>
}
