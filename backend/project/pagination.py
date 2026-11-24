from rest_framework.pagination import PageNumberPagination


class StandardResultsSetPagination(PageNumberPagination):
    page_size = 20
    page_size_query_param = 'page_size'
    max_page_size = 100


class OptionalPagination(StandardResultsSetPagination):
    """Server-side pagination that is opt-in per request.

    `?page=N` (optionally `&page_size=`) → the standard paginated envelope
    `{count, next, previous, results}`. Without `page` the full list is returned as a
    plain array, so pickers/dropdowns that need every row keep working unchanged.
    """

    def paginate_queryset(self, queryset, request, view=None):
        if self.page_query_param not in request.query_params:
            return None
        # Clamp out-of-range / invalid page numbers (e.g. the last row of the last page was just
        # deleted) to the nearest valid page instead of answering 404.
        paginator = self.django_paginator_class(queryset, self.get_page_size(request))
        self.page = paginator.get_page(request.query_params.get(self.page_query_param))
        self.request = request
        return list(self.page)

    def get_paginated_response(self, data):
        response = super().get_paginated_response(data)
        response.data['page'] = self.page.number
        response.data['total_pages'] = self.page.paginator.num_pages
        return response


def paginate_rows(request, rows, view=None):
    """Paginate an already-built list for APIViews. Returns a Response, or None when `?page` is absent."""
    paginator = OptionalPagination()
    page = paginator.paginate_queryset(rows, request, view)
    if page is None:
        return None
    return paginator.get_paginated_response(page)
