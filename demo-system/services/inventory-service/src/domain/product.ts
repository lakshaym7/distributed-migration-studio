export interface Product {
  sku: string;
  availableQuantity: number;
  unitPriceCents: number;
}

export interface OrderItemInput {
  sku: string;
  quantity: number;
}
