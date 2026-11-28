import { Campo } from "@/components/marco/Campo";
import { CATEGORIAS_PRODUCTO } from "@/lib/inventario/categorias-foto-producto";

// Issue #280 — «Categoría» del producto (lista fija de 14 + «Sin
// categoría»). Manda el VALOR (sin tilde); el servidor lo vuelve a
// validar con validarCategoria. Sirve en Server y Client Components.
export function SelectCategoriaProducto({ valorInicial, name = "categoria" }: { valorInicial?: string | null; name?: string }) {
  return (
    <Campo etiqueta="Categoría">
      <select name={name} defaultValue={valorInicial ?? ""} className="zx-control">
        <option value="">Sin categoría</option>
        {CATEGORIAS_PRODUCTO.map((c) => (
          <option key={c.valor} value={c.valor}>
            {c.etiqueta}
          </option>
        ))}
      </select>
    </Campo>
  );
}
