// Modo horizontal dentro do jogo: o app hospedeiro (Muse) trava em
// retrato, então o jogo gira a própria tela 90° dentro da viewport
// vertical (largura/altura trocadas, tela toda). Ao virar o celular
// fisicamente de lado, o jogo aparece na horizontal preenchendo a
// tela. Botões e menus seguem o toque sozinhos (o navegador acerta o
// hit-test de elementos transformados), mas quem lê clientX/clientY
// na mão — arrastar a câmera, tocar num animal, joystick, ossos do
// editor — precisa converter as coordenadas da tela física para as
// coordenadas do conteúdo girado. É o que estes helpers fazem.
//
// Conteúdo girado 90° no sentido horário: o eixo x do conteúdo aponta
// para baixo na tela física (+clientY) e o eixo y do conteúdo aponta
// para a esquerda (-clientX).

export const viewRotation = { rotated: false };

/** Pseudo-clientX no espaço do conteúdo (para deltas de arrasto). */
export const contentX = (e: { clientX: number; clientY: number }): number =>
  viewRotation.rotated ? e.clientY : e.clientX;

/** Pseudo-clientY no espaço do conteúdo (para deltas de arrasto). */
export const contentY = (e: { clientX: number; clientY: number }): number =>
  viewRotation.rotated ? -e.clientX : e.clientY;

/**
 * Ponto do toque dentro de um elemento (canvas), já no espaço do
 * conteúdo, com a largura/altura do conteúdo. `rect` é o
 * getBoundingClientRect do elemento: girado, ele é a caixa envolvente
 * (largura = altura do conteúdo, altura = largura do conteúdo).
 */
export function contentPoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { x: number; y: number; w: number; h: number } {
  if (!viewRotation.rotated) {
    return { x: clientX - rect.left, y: clientY - rect.top, w: rect.width, h: rect.height };
  }
  return {
    x: clientY - rect.top,
    y: rect.width - (clientX - rect.left),
    w: rect.height,
    h: rect.width,
  };
}
