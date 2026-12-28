# Importar productos: instrucciones

Para quien administra los productos de una instalación con catálogo propio. En Rhino no aplica: ahí los
productos vienen de Rhino Code.

Sirve para agregar muchos productos de una vez, o para cambiar el nombre, el código de barras o el estado
de los que ya existen. **Solo cambia el catálogo**: no toca piezas, etiquetas impresas, racks, conteos ni
Movimientos.

## Antes de empezar

1. Entra a **Productos** y toca **Importar productos**.
2. Descarga la plantilla. **Si trabajas en Excel, usa la plantilla de Excel (.xlsx).** Al abrir un CSV, Excel
   quita los ceros a la izquierda sin avisar. El CSV es para archivos que salen de otro sistema.
3. Borra las filas de EJEMPLO. No cambies los encabezados.

| Columna | Qué escribir | Si la dejas vacía |
| --- | --- | --- |
| `sku` | El código, hasta 64 caracteres. Si ya existe, la fila cambia ese producto; si no, lo agrega | No se puede |
| `name` | El nombre, hasta 300 caracteres | El producto **queda sin nombre**, aunque ya tuviera uno |
| `barcode` | El código de barras, hasta 64 caracteres. No se repite entre productos | El producto **queda sin código de barras**, aunque ya tuviera uno |
| `active` | `sí` = se puede elegir al imprimir. `no` = ya no se puede elegir | No se puede |

- `000123` y `123` son **dos productos distintos**.
- Mayúsculas y minúsculas son lo mismo en el código: `abc-1` es `ABC-1`. El código guardado no cambia de
  escritura.
- En `active` solo se acepta `sí`, `si` o `no`, con mayúsculas o minúsculas. No sirven `1`, `0`, `x`, `activo`
  ni VERDADERO.
- **Los productos que no están en el archivo no cambian.** Importar nunca borra ni desactiva lo que falta.
- Para cambiar un solo dato de un producto, escribe también los otros: una celda vacía borra.
- Hasta 1,000 productos y 2 MB por archivo. Si tienes más, divídelo en varios.

## Importar

1. **Elegir archivo** y luego **Revisar archivo**. Todavía no se guarda nada.
2. Mira la revisión: cuántos son nuevos, cuántos cambian, cuántos quedan igual. En cada fila que cambia ves lo
   de antes y lo de después. En rojo, lo que se borra; también dice qué se desactiva.
3. Si todo está bien, toca **Importar…**, lee el resumen y toca **Sí, importar**. Se importa todo o nada.
4. Guarda el **Folio** si quieres poder preguntar después por esa importación.

Tienes 30 minutos para confirmar. Después hay que revisar el archivo otra vez.

**Cancelar** no cambia ningún producto, pero no es lo mismo en cada paso:

| Dónde | Qué hace |
| --- | --- |
| Mientras dice "Revisando…" | Deja de esperar. El archivo sigue elegido y puedes revisarlo otra vez. Si la app ya lo había leído, esa revisión no se ve en ningún lado y vence sola. |
| En la revisión | La retira: desde ese momento nadie puede importarla, tampoco tú. Está hecho cuando lees **"Se canceló la revisión. No se importó nada."** |
| En la pregunta "¿Importar estos productos?" | Solo cierra la pregunta. La revisión sigue ahí y todavía puedes importarla. |

Cerrar la pestaña no cancela la revisión: vence sola a los 30 minutos.

## Corregir errores

Mientras haya una fila con error **no se importa nada**, tampoco las que están bien. La revisión dice la fila
(la misma que muestra Excel), la celda y qué corregir. **Descargar los errores** baja la lista en un CSV, para
tenerla al lado mientras corriges.

1. Abre **tu** archivo, no el de los errores, y corrige las filas.
2. Guárdalo.
3. **Elegir el archivo corregido**, elígelo de nuevo y **Revisar archivo**.

| Mensaje | Qué hacer |
| --- | --- |
| "Es un número o una fecha, no texto" | Excel guardó el código como número y pudo quitarle ceros o cifras. Selecciona la columna, dale formato de **Texto** y **vuelve a escribir el código completo**. Cambiar solo el formato no recupera los ceros. Toma el código de donde salió, no de la celda. |
| "Excel lo convirtió en número y se perdieron cifras" | En un CSV el código quedó como `7.5E+12`. Escribe el código completo; es más seguro pasar todo a la plantilla de Excel. |
| "El mismo código está en varias filas" | Deja una sola fila por producto. |
| "Ese código de barras ya es del producto …" | Otro producto ya lo tiene. Corrige el que esté mal. Para pasarlo de uno a otro, pon los dos productos en el archivo. |
| "Escribe sí o no" | En `active`, solo `sí` o `no`. |
| "Tiene espacios especiales o caracteres que no se ven" | Viene de copiar y pegar. Borra la celda y escribe el dato a mano. |
| "Los acentos llegaron dañados" / "no está en UTF-8" | En Excel: Guardar como → **CSV UTF-8**, o mejor .xlsx. |
| "La celda … tiene una fórmula" | Copia las celdas y pégalas como **valores**. |
| "Las columnas no están separadas con comas" | El archivo usa punto y coma o tabulador. Pásalo a la plantilla de Excel. |
| "Hay comillas mal puestas en la línea …" | Un texto con comas va entre comillas: `"Medallón, claro"`. Una comilla de adentro se escribe dos veces: `"3"" de ancho"`. |
| "tiene hojas ocultas", "La fila … está oculta o filtrada", "celdas combinadas", "vínculos", "macros" | La app solo importa lo que se ve. Quita eso, o copia los productos a la plantilla y pega solo valores. |
| "Es un Excel antiguo (.xls) o tiene contraseña" | Quita la contraseña y guárdalo como **Libro de Excel (.xlsx)**. |

## Si algo se interrumpe

| Lo que ves | Qué pasó | Qué hacer |
| --- | --- | --- |
| "No sabemos si se importó" | Se envió, y la respuesta no llegó | Toca **Reintentar**. Si ya se había importado, ves su resultado y no se repite. |
| "Una importación quedó sin respuesta", con dos botones | Lo mismo, y además se cerró la ventana o se recargó la página | **Comprobar**: si ya se hizo, ves su folio; si no había llegado, **se hace en ese momento** con lo que ya habías revisado. **Cancelar la importación**: si no se había hecho, ya no se hará; si ya se había hecho, te lo dice y ves su folio, porque no se deshace. |
| Lo mismo, solo con **Comprobar** | Después de enviarla se cerró tu sesión o perdiste el permiso | **Comprobar** nunca importa en este caso. Si ya se había hecho, ves su folio. Si no, queda cancelada y revisas el archivo otra vez. |
| "Tu cuenta no puede administrar los productos" al confirmar | Te quitaron el permiso antes de importar. No se importó nada | Pide el permiso. Cuando vuelva, elige y revisa el archivo de nuevo: ese intento no se repite solo. |
| "No sabemos si la revisión se canceló" | Se pidió cancelar, y la respuesta no llegó | **Cancelar otra vez**. Si no hay conexión, **Salir sin cancelar**: no se importa nada sin que tú lo confirmes, y la revisión vence sola a la hora que dice. |
| "Ya no se podía cancelar: esta importación ya se había hecho" | Se confirmó antes de cancelar, por ejemplo en otra pestaña | No se deshizo nada. El recibo dice qué cambió. |
| "Alguien cambió productos de este archivo después de que lo revisaste" | Otra persona guardó un cambio. No se importó nada | **Revisar otra vez** y mira de nuevo los cambios: tu archivo reemplazaría los de la otra persona. |
| "La revisión de este archivo venció o ya no es la última" | Pasaron 30 minutos, o revisaste otros cinco archivos. Esta vez no se importó nada | **Revisar otra vez**. |
| "El archivo cambió desde que lo elegiste" | Lo guardaste después de elegirlo | Elígelo otra vez. |
| "Cambió la sesión" / "entró otra cuenta" | Otra persona entró en este navegador | Entra con tu cuenta y empieza de nuevo. No se importó nada en ese intento. |
| Cerraste la pestaña y no sabes si terminó | El aviso para comprobar vive en esa pestaña | Revisa el mismo archivo otra vez. Si dice "no hay nada que importar", ya estaba hecho. |

**Importar dos veces el mismo archivo no hace daño:** la segunda vez dice que no hay nada que importar, o
muestra lo que alguien cambió mientras tanto.

**No hay botón para deshacer.** Para regresar un cambio, importa un archivo con los datos de antes, o edita
cada producto. Si lo piensas necesitar, copia lo de antes de la revisión antes de confirmar. Un producto que se
agregó por error se desactiva; no se borra.
