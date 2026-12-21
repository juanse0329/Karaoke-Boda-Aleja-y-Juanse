# Guía gráfica

Línea visual del karaoke: papel crema, verde oliva, eucaliptos en acuarela y botones de vidrio. Sirve para que cualquier pantalla o pieza nueva combine con la app.

![Pantalla de inicio de la tablet](img/tablet-inicio.webp)

## Color

![Paleta de colores](img/paleta.webp)

| Color | Código | Variable CSS | Uso |
|---|---|---|---|
| Crema | `#F7F7F2` | `--bg-color` | Fondo de todas las pantallas |
| Oliva claro | `#E4E7DC` | `--olive-light` | Rellenos suaves |
| Oliva | `#6B7456` | `--olive-main` | Títulos, botones principales, íconos |
| Oliva oscuro | `#4C543B` | `--olive-dark` | Subtítulos y etiquetas |
| Texto | `#383B33` | `--text-dark` | Texto corrido |
| Café | `#6E5648` | `--brown` | Detener, borrar, fallas |
| Café profundo | `#59463B` | `--brown-deep` | Botón café al pasar el cursor |
| Mostaza | `#C49A3A` | — | Solo el punto de advertencia |

- El verde oliva domina y el café aparece solo cuando algo se detiene, se borra o falla.
- No se usa rojo para los errores ni negro puro para los textos.
- La mostaza nunca va en texto: casi no se lee sobre crema.
- En el código usa las variables, no el número del color.

## Tipografía

| Fuente | Dónde | Ejemplos |
|---|---|---|
| **Alex Brush** | Títulos grandes y nombre de quien sigue | *Karaoke*, *Panel Admin* |
| **Cormorant Garamond** cursiva | Mensajes de la TV | *¡Lo hiciste increíble!* |
| **Montserrat** 400, 500 y 600 | Todo lo demás | Botones, listas, textos |

- Alex Brush va siempre en un solo tono oliva, sin sombra ni contorno, y nunca toda en mayúsculas.
- Los subtítulos de portada van en Montserrat 600, mayúsculas y letras separadas: ALEJA Y JUANSE • NUESTRA BODA.
- Los tamaños se ajustan a la pantalla con `clamp()`.
- Las tres fuentes vienen de Google Fonts. Si un dispositivo no las tiene guardadas y no hay internet, usa las de reserva y el título cambia de aspecto.
- La fuente local RhymeTH es de la versión anterior. Solo queda en la marca de agua del teleprompter; no la uses en piezas nuevas.

## Botones

![Botones, pestañas y estados](img/componentes.webp)

Parecen vidrio: translúcidos, con brillo arriba y sombra suave. Al presionarlos se hunden y rebotan.

| Clase | Cuándo usarla |
|---|---|
| `btn-primary btn-lg` | La acción de una portada |
| `btn-primary` | La acción principal de una tarjeta |
| `btn-secondary`, `btn-outline` | Acciones de apoyo. Con `is-active`, la opción elegida. |
| `btn-danger` | Detener, cancelar o borrar |
| `fs-btn` | Pantalla completa |

- Forma de píldora en portadas y pestañas; esquinas de 14 px en los demás.
- Cada variante solo cambia variables `--lg-…`. El vidrio es común: no lo copies en una clase nueva.
- Todo botón de acción lleva ícono y texto corto.

## Tarjetas

Usa la clase `card`: blanco translúcido, esquinas de 22 px y sombra verdosa muy suave. Las secciones que se abren y cierran llevan además `collapsible`.

## Íconos

Son dibujos de línea en `index.html` y toman el color del texto. Se insertan así:

```html
<svg class="ic" aria-hidden="true"><use href="#i-play"/></svg>
```

Disponibles: `play`, `pause`, `stop`, `rewind`, `forward`, `prev`, `next`, `volume`, `mute`, `note`, `notes-leaf`, `search`, `fullscreen`, `plus`, `arrow-left`, `trash`, `cloud`, `tv`, `check`, `laptop`, `globe`, `refresh`.

## Ilustraciones

Aleja, Juanse y Haru, estilo chibi: cabeza grande, cuerpo pequeño y vestidos de boda.

| | | | |
|---|---|---|---|
| <img src="../Ilustraciones/Aleja%20Cantando.webp" width="150" alt="Aleja cantando"><br>Aleja Cantando | <img src="../Ilustraciones/Aleja%20Microfono.webp" width="150" alt="Aleja con micrófono"><br>Aleja Microfono | <img src="../Ilustraciones/Aleja%20Felicitaciones.webp" width="150" alt="Aleja felicitando"><br>Aleja Felicitaciones | <img src="../Ilustraciones/Aleja%20Pensando.webp" width="150" alt="Aleja pensando"><br>Aleja Pensando |
| <img src="../Ilustraciones/Juanse%20Tapando%20los%20oidos.webp" width="150" alt="Juanse tapándose los oídos"><br>Juanse Tapando los oidos | <img src="../Ilustraciones/Juanse%20Tecnico.webp" width="150" alt="Juanse técnico"><br>Juanse Tecnico | <img src="../Ilustraciones/Juanse%20Aplaudiendo.webp" width="150" alt="Juanse aplaudiendo"><br>Juanse Aplaudiendo | <img src="../Ilustraciones/Juanse%20Pensando.webp" width="150" alt="Juanse pensando"><br>Juanse Pensando |
| <img src="../Ilustraciones/Juanse%20Tu%20turno.webp" width="150" alt="Juanse con letrero de tu turno"><br>Juanse Tu turno | <img src="../Ilustraciones/Haru%20Aullando.webp" width="150" alt="Haru aullando"><br>Haru Aullando | <img src="../Ilustraciones/Haru%20Dos%20Patas.webp" width="150" alt="Haru en dos patas"><br>Haru Dos Patas | <img src="../Ilustraciones/Haru%20Sentada.webp" width="150" alt="Haru sentada"><br>Haru Sentada |
| <img src="../Ilustraciones/Haru%20Pensando.webp" width="150" alt="Haru pensando"><br>Haru Pensando | <img src="../Ilustraciones/Haru%20Tapandose.webp" width="150" alt="Haru tapándose"><br>Haru Tapandose | | |

| Momento | Quiénes salen |
|---|---|
| TV en espera | Aleja Cantando, Haru Aullando, Juanse Tapando los oidos |
| Turno siguiente | Juanse Tu turno, Haru Pensando, Aleja Microfono |
| Felicitaciones | Aleja Felicitaciones, Haru Dos Patas, Juanse Aplaudiendo |
| Inicio de la tablet | Aleja Microfono, Haru Sentada, Juanse Tecnico |
| Sin resultados o error | Haru Tapandose |

- **No se animan.** El movimiento queda para el fondo.
- **Proporción:** Haru es de tamaño medio. Su imagen mide la mitad de la de Aleja y Juanse, y 0,6 cuando está en dos patas.
- Haru va en el centro del trío.
- La sombra bajo los pies la pone el CSS. La imagen va sin sombra.
- **Archivo nuevo:** WebP con fondo transparente, 1024 × 1024 para personas y recortado al borde para Haru, con el nombre `Personaje Accion.webp`.

## Fondo

| Rama de arriba | Rama de abajo |
|---|---|
| <img src="../Footage/rama-arriba.webp" width="220" alt="Rama de eucalipto para la esquina superior derecha"> | <img src="../Footage/rama-abajo.webp" width="280" alt="Rama de eucalipto para la esquina inferior izquierda"> |

- **Ramas:** una arriba a la derecha y otra abajo a la izquierda, detrás de las ilustraciones. Durante un video quedan ocultas.
- **Ondas:** dos ondas oliva que giran muy lento, en 48 y 64 segundos.
- **Partículas:** notas y estrellas que suben en la TV. En la tablet no se usan, para que se lea mejor.

## Movimiento

- Los cambios de pantalla y menús duran entre 0,2 y 0,6 segundos.
- El rebote de los botones se apaga si el dispositivo pide reducir el movimiento.

## Textos

- De tú, alegres y cortos: "¡Anímate a cantar!", "¡Prepárate!".
- Los botones empiezan con verbo: *Buscar canción*, *Pedir otra canción*.
- Los errores dicen qué pasó y qué hacer, sin términos técnicos.
